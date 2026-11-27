"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/auth/form-field";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { DiaryLayout } from "@/components/diary/diary-layout";
import { Button } from "@/components/ui/button";
import {
  getCounselorApplication,
  resubmitCounselorApplication,
  submitCounselorApplication,
  updateCounselorProfile,
} from "@/lib/api/counselor-applications";
import { ApiError } from "@/lib/api/client";
import { isCounselor, isCounselorEligible } from "@/lib/auth/capabilities";
import { getSessionGeneration } from "@/lib/auth/session";
import { getFieldErrors } from "@/lib/forms";
import { counselorProfileSchema } from "@/schemas/counselor-profile";
import type { CounselorApplicationResponse, CounselorApprovalStatus, CounselorProfileInput } from "@/types/api";

const statusLabels: Record<CounselorApprovalStatus, string> = {
  PENDING: "Pending review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SUSPENDED: "Suspended",
};

const fields = ["professionalTitle", "biography"] as const;
type Field = typeof fields[number];
type Draft = Partial<Record<Field, string>>;

function mutationMessage(status: number | undefined, applying: boolean) {
  if (status === 400) return "The profile details could not be accepted. Check the fields and try again.";
  if (status === 401) return "Your session could not be verified. Check your session and try again.";
  if (status === 403) return applying
    ? "Your application cannot be submitted right now. Further review may be required."
    : "This change is not currently permitted.";
  if (status === 404 || status === 409) return "The application could not be changed in its current state. Review the latest status before trying again.";
  return "The result of your change could not be confirmed. Check the latest status before trying again.";
}

function ApplicationSession() {
  const { currentUser, sessionGeneration, retryIdentity } = useAuth();
  const userId = currentUser?.userId;
  const [application, setApplication] = useState<CounselorApplicationResponse | null>();
  const [draft, setDraft] = useState<Draft>({});
  const [fieldErrors, setFieldErrors] = useState<Draft>({});
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<"load" | "write" | null>(null);
  const activeRequest = useRef<symbol | null>(null);
  const initialized = useRef(false);

  useEffect(() => () => {
    activeRequest.current = null;
  }, []);

  const run = useCallback(async (
    kind: "load" | "write",
    operation: (isCurrent: () => boolean) => Promise<void>,
  ) => {
    if (activeRequest.current || getSessionGeneration() !== sessionGeneration) return;
    const request = Symbol();
    activeRequest.current = request;
    const isCurrent = () => activeRequest.current === request && getSessionGeneration() === sessionGeneration;
    setBusy(kind);
    try {
      await operation(isCurrent);
    } finally {
      if (isCurrent()) {
        activeRequest.current = null;
        setBusy(null);
      }
    }
  }, [sessionGeneration]);

  const load = useCallback(async (ownerId: string, isCurrent: () => boolean) => {
    setLookupError(null);
    try {
      const result = await getCounselorApplication();
      if (!isCurrent()) return false;
      if (result.userId !== ownerId) throw new Error("Unexpected application owner.");
      setApplication(result);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      if (error instanceof ApiError && error.status === 404) {
        setApplication(null);
        return true;
      }
      setLookupError("Application status could not be loaded. Refresh status to try again.");
      return false;
    }
  }, []);

  useEffect(() => {
    if (!userId || initialized.current) return;
    const frame = window.requestAnimationFrame(() => {
      initialized.current = true;
      void run("load", async (isCurrent) => { await load(userId, isCurrent); });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [load, run, userId]);

  function refreshStatus() {
    if (!userId) return;
    void run("load", async (isCurrent) => {
      setSuccess(null);
      if (await load(userId, isCurrent) && isCurrent()) {
        await retryIdentity({ fresh: true });
        if (isCurrent()) setSuccess("Application status refreshed.");
      }
    });
  }

  const status = application?.approvalStatus;
  const canResubmit = status === "REJECTED" && isCounselor(currentUser);
  const canWrite = application === null || status === "PENDING" || status === "APPROVED" || canResubmit;
  const action = !application ? "Apply" : status === "REJECTED" ? "Resubmit" : "Save profile";
  const value = (field: Field) => draft[field] ?? application?.[field] ?? "";

  function edit(field: Field, next: string) {
    setDraft((previous) => ({ ...previous, [field]: next === (application?.[field] ?? "") ? undefined : next }));
    setFieldErrors((previous) => ({ ...previous, [field]: undefined }));
    setFormError(null);
    setSuccess(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId || !canWrite || lookupError || activeRequest.current) return;
    setFormError(null);
    setSuccess(null);

    const changes: CounselorProfileInput = {};
    for (const field of fields) {
      const next = draft[field];
      if (next !== undefined && next !== (application?.[field] ?? "")) {
        changes[field] = next === "" ? null : next;
      }
    }
    const parsed = counselorProfileSchema.safeParse(changes);
    if (!parsed.success) {
      setFieldErrors(getFieldErrors(parsed.error));
      return;
    }
    setFieldErrors({});
    if (action === "Save profile" && Object.keys(parsed.data).length === 0) {
      setFormError("There are no profile changes to save.");
      return;
    }

    void run("write", async (isCurrent) => {
      const write = action === "Apply" ? submitCounselorApplication
        : action === "Resubmit" ? resubmitCounselorApplication : updateCounselorProfile;
      let result: CounselorApplicationResponse;
      try {
        result = await write(parsed.data);
        if (result.userId !== userId) throw new Error("Unexpected application owner.");
      } catch (error) {
        if (!isCurrent()) return;
        const responseStatus = error instanceof ApiError ? error.status : undefined;
        setFormError(mutationMessage(responseStatus, action === "Apply"));
        if (responseStatus === 404 || responseStatus === 409 || responseStatus === undefined || responseStatus >= 500) {
          if (await load(userId, isCurrent) && isCurrent()) await retryIdentity({ fresh: true });
        }
        return;
      }

      if (isCurrent()) {
        setApplication(result);
        setDraft({});
        setSuccess(action === "Apply" ? "Application submitted."
          : action === "Resubmit" ? "Application resubmitted." : "Professional profile saved.");
      }
      if (getSessionGeneration() === sessionGeneration) await retryIdentity({ fresh: true });
    });
  }

  return (
    <ProtectedRoute>
      <DiaryLayout>
        <main className="mx-auto max-w-3xl px-6 py-10 sm:py-14">
          <header className="flex flex-wrap items-start justify-between gap-4">
            <h1 className="text-2xl font-semibold sm:text-3xl">Counselor application</h1>
            <Button
              disabled={busy !== null || (application === undefined && !lookupError)}
              className="border border-border bg-card text-foreground"
              onClick={refreshStatus}
            >
              Refresh status
            </Button>
          </header>

          <section className="mt-6 space-y-5 rounded-lg border border-border bg-card p-5 sm:p-7" aria-label="Application status and profile" aria-busy={busy !== null}>
            {busy === "load" || (application === undefined && !lookupError) ? (
              <p className="text-sm text-muted-foreground" role="status">Loading application status...</p>
            ) : null}
            {lookupError ? <p className="text-sm text-red-700" role="alert">{lookupError}</p> : null}
            {application !== undefined && (
              <>
                <div className="space-y-2">
                  <h2 className="text-lg font-semibold">{status ? statusLabels[status] : "Not submitted"}</h2>
                  {status === "PENDING" && <p className="text-sm text-muted-foreground">Counselor access requires approval. Submitting the application or editing the profile does not grant access.</p>}
                  {status === "APPROVED" && !isCounselorEligible(currentUser) && <p className="text-sm text-muted-foreground">Counselor features are currently unavailable.</p>}
                  {status === "REJECTED" && !canResubmit && <p className="text-sm text-muted-foreground">Resubmission is currently unavailable.</p>}
                  {status === "SUSPENDED" && <p className="text-sm text-muted-foreground">Counselor features are unavailable and your profile is read-only.</p>}
                </div>
                {application?.approvalStatus === "REJECTED" && application.rejectionReason && (
                  <div className="border-l-2 border-border pl-4">
                    <h3 className="text-sm font-medium">Rejection feedback</h3>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm">{application.rejectionReason}</p>
                  </div>
                )}
                {canWrite ? (
                  <form onSubmit={submit} noValidate>
                    <fieldset disabled={busy !== null || Boolean(lookupError)} className="min-w-0 space-y-4">
                      <FormField
                        id="professional-title"
                        name="professionalTitle"
                        label="Professional title (optional)"
                        value={value("professionalTitle")}
                        onChange={(event) => edit("professionalTitle", event.target.value)}
                        error={fieldErrors.professionalTitle}
                      />
                      <div className="space-y-2">
                        <label htmlFor="biography" className="text-sm font-medium">Biography (optional)</label>
                        <textarea
                          id="biography"
                          name="biography"
                          rows={5}
                          value={value("biography")}
                          onChange={(event) => edit("biography", event.target.value)}
                          aria-invalid={Boolean(fieldErrors.biography)}
                          aria-describedby={fieldErrors.biography ? "biography-error" : undefined}
                          className="block w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-foreground focus:ring-2 focus:ring-foreground/10"
                        />
                        {fieldErrors.biography && <p id="biography-error" className="text-sm text-red-700" role="alert">{fieldErrors.biography}</p>}
                      </div>
                      <Button type="submit" disabled={busy !== null || Boolean(lookupError)}>
                        {busy === "write" ? "Saving..." : action}
                      </Button>
                    </fieldset>
                  </form>
                ) : application && (
                  <dl className="space-y-3 text-sm">
                    <div><dt className="font-medium">Professional title</dt><dd className="break-words">{application.professionalTitle ?? "Not provided"}</dd></div>
                    <div><dt className="font-medium">Biography</dt><dd className="whitespace-pre-wrap break-words">{application.biography ?? "Not provided"}</dd></div>
                  </dl>
                )}
              </>
            )}
            {formError ? <p role="alert" className="text-sm text-red-700">{formError}</p> : null}
            {success ? <p role="status" className="text-sm text-green-700">{success}</p> : null}
          </section>
        </main>
      </DiaryLayout>
    </ProtectedRoute>
  );
}

export default function CounselorApplicationPage() {
  const { sessionGeneration } = useAuth();
  // Keep the form draft through transient identity failures, but never across sessions.
  return <ApplicationSession key={sessionGeneration} />;
}

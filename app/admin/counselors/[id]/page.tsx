"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CounselorReviewHistory } from "@/components/admin/counselor-review-history";
import { useReviewScope } from "@/components/admin/use-review-scope";
import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/auth/form-field";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import {
  accountStatus, applicantName, formatReviewDate, profileStatuses, reviewFilter, reviewPath, reviewQuery, validDecisions,
} from "@/lib/admin/counselor-review";
import {
  approveCounselor, getCounselorReview, getCounselorReviewHistory, isCounselorProfileId,
  rejectCounselor, reinstateCounselor, suspendCounselor, type CounselorDecision,
} from "@/lib/api/admin-counselors";
import { ApiError } from "@/lib/api/client";
import { counselorDecisionReasonSchema } from "@/schemas/counselor-profile";
import type { AdminCounselorProfile, CounselorReviewEvent } from "@/types/api";

const decisions = {
  approve: { label: "Approve", success: "Application approved.", description: "Approve this counselor application." },
  reject: { label: "Reject", success: "Application rejected.", description: "The applicant can see this reason while the application is rejected." },
  suspend: { label: "Suspend", success: "Counselor profile suspended. Existing sharing grants were revoked.", description: "This revokes this counselor's existing diary sharing grants. Diaries and relationships are preserved." },
  reinstate: { label: "Reinstate", success: "Counselor profile reinstated. Previous sharing grants were not restored.", description: "Previous sharing grants will not be restored. Clients must explicitly share entries again." },
} satisfies Record<CounselorDecision, { label: string; success: string; description: string }>;

type Load<T> = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; value: T };
type Current = () => boolean;
type Operation = "loading" | "checking" | "deciding";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="text-sm font-medium">{label}</dt><dd className="mt-1 whitespace-pre-wrap wrap-break-word text-sm text-muted-foreground">{children}</dd></div>;
}

function ProfileFields({ profile }: { profile: AdminCounselorProfile }) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      <Field label="Application status">{profileStatuses[profile.approvalStatus]}</Field>
      <Field label="Account status">{accountStatus(profile)}</Field>
      <Field label="Counselor profile ID">{profile.id}</Field>
      <Field label="Applicant user ID">{profile.userId}</Field>
      <Field label="Username">{profile.user.username ? "@" + profile.user.username : "Not provided"}</Field>
      <Field label="Submitted"><time dateTime={profile.createdAt}>{formatReviewDate(profile.createdAt, true)}</time></Field>
      <Field label="Profile updated"><time dateTime={profile.updatedAt}>{formatReviewDate(profile.updatedAt, true)}</time></Field>
      {profile.user.deletedAt && <Field label="Account deleted"><time dateTime={profile.user.deletedAt}>{formatReviewDate(profile.user.deletedAt, true)}</time></Field>}
      <Field label="Professional title">{profile.professionalTitle ?? "Not provided"}</Field>
      <Field label="Biography">{profile.biography ?? "Not provided"}</Field>
      {profile.rejectionReason && (
        <Field label={profile.approvalStatus === "REJECTED" ? "Rejection reason" : "Previous rejection reason"}>{profile.rejectionReason}</Field>
      )}
      {([["Last approval", profile.approvedAt, profile.approvedById], ["Last rejection", profile.rejectedAt, profile.rejectedById],
        ["Last suspension", profile.suspendedAt, profile.suspendedById]] as const).map(([label, at, actor]) => (
        (at || actor) && <Field label={label} key={label}>
          {at && <time dateTime={at}>{formatReviewDate(at, true)}</time>}
          {actor && <span className="block">Actor user ID: {actor}</span>}
        </Field>
      ))}
    </dl>
  );
}

function ReviewDetail({ id }: { id: string }) {
  const { currentUser, retryIdentity } = useAuth();
  const reviewerId = currentUser?.userId;
  const captureScope = useReviewScope();
  const [profile, setProfile] = useState<Load<AdminCounselorProfile>>({ phase: "loading" });
  const [history, setHistory] = useState<Load<CounselorReviewEvent[]>>({ phase: "loading" });
  const [busy, setBusy] = useState<Operation | null>(null);
  const [denied, setDenied] = useState(false);
  const [confirmation, setConfirmation] = useState<CounselorDecision | null>(null);
  const [draft, setDraft] = useState({ action: "" as CounselorDecision | "", reason: "" });
  const [fieldError, setFieldError] = useState<string>();
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const inFlight = useRef(false);
  const confirmHeading = useRef<HTMLHeadingElement>(null);

  const run = useCallback(async (operation: Operation, task: (current: Current) => Promise<void>) => {
    const current = captureScope();
    if (inFlight.current || !current()) return;
    inFlight.current = true;
    setBusy(operation);
    try {
      await task(current);
    } finally {
      inFlight.current = false;
      if (current()) setBusy(null);
    }
  }, [captureScope]);

  const readProfile = useCallback(async (current: Current) => {
    setProfile({ phase: "loading" });
    try {
      const result = await getCounselorReview(id);
      if (!current()) return null;
      if (result.id !== id) throw new Error("Unexpected counselor profile.");
      setProfile({ phase: "ready", value: result });
      return result;
    } catch (error) {
      if (!current()) return null;
      const status = error instanceof ApiError ? error.status : undefined;
      if (status === 403) setDenied(true);
      setProfile({
        phase: "error",
        message: status === 404 || status === 400 ? "This counselor profile is unavailable." : "The counselor profile could not be loaded.",
      });
      return null;
    }
  }, [id]);

  const readHistory = useCallback(async (current: Current) => {
    setHistory({ phase: "loading" });
    try {
      const result = await getCounselorReviewHistory(id);
      if (current()) setHistory({ phase: "ready", value: result });
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError && error.status === 403) setDenied(true);
      setHistory({ phase: "error", message: "Review history could not be loaded." });
    }
  }, [id]);

  const reload = useCallback(async (current: Current) => {
    await Promise.all([readProfile(current), readHistory(current)]);
  }, [readProfile, readHistory]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void run("loading", reload));
    return () => window.cancelAnimationFrame(frame);
  }, [reload, run]);

  useEffect(() => { if (confirmation) confirmHeading.current?.focus(); }, [confirmation]);

  const details = profile.phase === "ready" ? profile.value : null;
  const ownProfile = details?.userId === reviewerId;
  const actions = details && !ownProfile ? validDecisions[details.approvalStatus] : [];

  function prepare(action: CounselorDecision) {
    if (denied || !actions.includes(action)) return;
    void run("checking", async (current) => {
      setConfirmation(null);
      setNotice(null);
      setSuccess(null);
      setFieldError(undefined);
      const fresh = await readProfile(current);
      if (!fresh || !current()) return;
      if (fresh.userId === reviewerId || !validDecisions[fresh.approvalStatus].includes(action)) {
        setNotice("The application state changed. Review the current profile before making a decision.");
        await readHistory(current);
        return;
      }
      setDraft((previous) => previous.action === action ? previous : { action, reason: "" });
      setConfirmation(action);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (denied || !confirmation || !details || !actions.includes(confirmation) || inFlight.current) return;
    const action = confirmation;
    const parsed = counselorDecisionReasonSchema.safeParse(draft.reason);
    if (action !== "approve" && !parsed.success) {
      setFieldError(parsed.error.issues[0]?.message);
      return;
    }
    const reason = parsed.success ? parsed.data : "";
    void run("deciding", async (current) => {
      setNotice(null);
      setFieldError(undefined);
      try {
        const updated = await (
          action === "approve" ? approveCounselor(id) :
          action === "reject" ? rejectCounselor(id, reason) :
          action === "suspend" ? suspendCounselor(id, reason) : reinstateCounselor(id, reason)
        );
        if (!current()) return;
        if (updated.id !== id || updated.userId !== details.userId) throw new Error("Unexpected counselor profile.");
        setProfile({ phase: "ready", value: updated });
        setConfirmation(null);
        setDraft({ action: "", reason: "" });
        setSuccess(decisions[action].success);
        await readHistory(current);
      } catch (error) {
        if (!current()) return;
        const status = error instanceof ApiError ? error.status : undefined;
        if (status === 400) {
          if (action === "approve") setNotice("The approval request was invalid.");
          else setFieldError("The reason was not accepted. Check it and try again.");
          return;
        }
        setConfirmation(null);
        if (status === 403) {
          setDenied(true);
          return;
        }
        if (status === 404) {
          setProfile({ phase: "error", message: "This counselor profile is unavailable." });
          return;
        }
        setNotice(status === 409
          ? "The decision could not be applied to the current profile. Review the refreshed status before confirming again."
          : status === 401
            ? "The decision was not retried after session verification. Review the status before confirming again."
            : "The decision could not be confirmed. Review the refreshed status and history before confirming again.");
        await reload(current);
      }
    });
  }

  if (denied) return (
    <div className="space-y-3">
      <DiaryError message="You do not have permission to complete this review." />
      <Button disabled={busy !== null} onClick={() => void run("loading", async (current) => {
        await retryIdentity();
        if (!current()) return;
        setConfirmation(null);
        setProfile({ phase: "loading" });
        setHistory({ phase: "loading" });
        setDenied(false);
        await reload(current);
      })}>Retry access check</Button>
    </div>
  );

  return (
    <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className="min-w-0 space-y-5" aria-labelledby="profile-heading">
        <h1 id="profile-heading" className="text-2xl font-semibold wrap-break-word">{details ? applicantName(details) : "Counselor profile"}</h1>
        {profile.phase === "loading" && <p role="status">Loading counselor profile...</p>}
        {profile.phase === "error" && <>
          <DiaryError message={profile.message} />
          <Button disabled={busy !== null} onClick={() => void run("loading", reload)}>Retry profile</Button>
        </>}
        {details && <>
          <ProfileFields profile={details} />
          {ownProfile && <p role="status">Administrators cannot review their own applications.</p>}
          {details.approvalStatus === "REJECTED" && !ownProfile && <p className="text-sm">The applicant must resubmit before a new review.</p>}
          {notice && <DiaryError message={notice} />}
          {success && <p role="status" className="text-sm text-green-700">{success}</p>}
          {confirmation ? (
            <form className="space-y-4 border-t border-border pt-4" onSubmit={submit} aria-labelledby="confirm-heading" noValidate>
              <h2 ref={confirmHeading} tabIndex={-1} id="confirm-heading" className="text-lg font-semibold wrap-break-word">
                {decisions[confirmation].label} {applicantName(details)}
              </h2>
              <p className="text-sm">Current application status: {profileStatuses[details.approvalStatus]}</p>
              <p className="text-sm">{decisions[confirmation].description}</p>
              {confirmation !== "approve" && (
                <FormField id="decision-reason" name="reason" label="Reason" required value={draft.reason}
                  error={fieldError} disabled={busy !== null}
                  onChange={(event) => { setDraft({ action: confirmation, reason: event.target.value }); setFieldError(undefined); }}
                />
              )}
              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={busy !== null}>Confirm {confirmation}</Button>
                <Button className="border border-border bg-card text-foreground" disabled={busy !== null} onClick={() => setConfirmation(null)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-3" aria-label="Review decisions">
              {actions.map((action) => <Button key={action} disabled={busy !== null || history.phase !== "ready"} onClick={() => prepare(action)}>{decisions[action].label}</Button>)}
            </div>
          )}
        </>}
      </section>
      {profile.phase !== "error" && (
        <section className="min-w-0 space-y-4 border-t border-border pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6" aria-labelledby="history-heading">
          <h2 id="history-heading" className="text-lg font-semibold">Review history</h2>
          {history.phase === "loading" && <p role="status">Loading review history...</p>}
          {history.phase === "error" && <>
            <DiaryError message={history.message} />
            <Button disabled={busy !== null} onClick={() => void run("loading", async (current) => { await readHistory(current); })}>Retry history</Button>
          </>}
          {details && history.phase === "ready" && <CounselorReviewHistory events={history.value} />}
        </section>
      )}
    </div>
  );
}

export default function CounselorReviewDetailPage() {
  const { id } = useParams<{ id: string }>();
  const filter = reviewFilter(useSearchParams().get("status"));
  return (
    <>
      <Link className="text-sm font-medium underline underline-offset-4" href={reviewPath + reviewQuery(filter)}>Back to counselor review</Link>
      {isCounselorProfileId(id) ? <ReviewDetail key={id} id={id} /> : <p role="alert" className="mt-4">This counselor profile is unavailable.</p>}
    </>
  );
}

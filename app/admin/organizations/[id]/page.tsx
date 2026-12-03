"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  OrganizationAccessDenied, OrganizationDate, OrganizationStatusLabel, organizationErrorStatus, organizationStatuses, useOrganizationOperation,
} from "@/components/admin/organization-controls";
import { FormField } from "@/components/auth/form-field";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import { OrganizationHistory } from "@/components/admin/organization-history";
import { getAdminOrganization, isOrganizationId, organizationAdminPath, reactivateOrganization, suspendOrganization } from "@/lib/api/admin-organizations";
import { organizationReasonSchema } from "@/schemas/admin-organization";
import type { AdminOrganization, OrganizationStatus } from "@/types/admin-organizations";

const decisions = {
  suspend: {
    label: "Suspend",
    expected: "ACTIVE",
    success: "Organization suspended. Organization-associated diary-sharing grants were revoked.",
    description: "Suspension blocks organization-scoped operations and revokes organization-associated diary-sharing grants. It does not suspend individual accounts or memberships. Independent relationships and grants are unaffected.",
  },
  reactivate: {
    label: "Reactivate",
    expected: "SUSPENDED",
    success: "Organization reactivated. Previously revoked grants were not restored.",
    description: "Reactivation does not restore previously revoked diary-sharing grants. Clients must explicitly share entries again where appropriate.",
  },
} satisfies Record<string, { label: string; expected: OrganizationStatus; success: string; description: string }>;

type Decision = keyof typeof decisions;
type Details = { state: "loading" } | { state: "unavailable" } | { state: "error"; message: string } | { state: "ready"; value: AdminOrganization };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-sm font-medium">{label}</dt>
    <dd className="mt-1 whitespace-pre-wrap wrap-break-word text-sm text-muted-foreground">{children}</dd>
  </div>;
}

function OrganizationFields({ organization }: { organization: AdminOrganization }) {
  return <dl className="grid gap-5 sm:grid-cols-2">
    <Field label="Status"><OrganizationStatusLabel status={organization.status} /></Field>
    <Field label="Organization ID">{organization.id}</Field>
    <Field label="Created"><OrganizationDate value={organization.createdAt} showTime /></Field>
    <Field label="Updated"><OrganizationDate value={organization.updatedAt} showTime /></Field>
    {organization.description && <Field label="Description">{organization.description}</Field>}
    {organization.website && <Field label="Website">{organization.website}</Field>}
    {organization.logoUrl && <Field label="Logo URL">{organization.logoUrl}</Field>}
    {organization.suspendedAt && <Field label="Last suspended"><OrganizationDate value={organization.suspendedAt} showTime /></Field>}
    {organization.suspendedById && <Field label="Suspended by (user ID)">{organization.suspendedById}</Field>}
    {organization.suspensionReason && <Field label="Suspension reason">{organization.suspensionReason}</Field>}
    {organization.reactivatedAt && <Field label="Last reactivated"><OrganizationDate value={organization.reactivatedAt} showTime /></Field>}
  </dl>;
}

function Confirmation({ action, organization, busy, reason, error, onChange, onCancel, onSubmit }: {
  action: Decision;
  organization: AdminOrganization;
  busy: boolean;
  reason: string;
  error?: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    heading.current?.focus();
    return () => { element.close(); };
  }, []);

  return <dialog ref={dialog} aria-labelledby="organization-decision-heading" aria-describedby="organization-decision-impact"
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-lg backdrop:bg-black/40 sm:p-6"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <form className="space-y-4" noValidate onSubmit={onSubmit}>
      <h2 ref={heading} tabIndex={-1} id="organization-decision-heading" className="wrap-break-word text-lg font-semibold">{decisions[action].label} {organization.name}</h2>
      <p className="text-sm">Current organization status: {organizationStatuses[organization.status]}</p>
      <p id="organization-decision-impact" className="text-sm text-muted-foreground">{decisions[action].description}</p>
      <FormField id="organization-reason" label="Reason" required value={reason} error={error} disabled={busy} onChange={(event) => onChange(event.target.value)} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>Confirm {action}</Button>
        <Button className="border border-border bg-card text-foreground" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  </dialog>;
}

function OrganizationDetail({ id }: { id: string }) {
  const { busy, denied, run, retryAccess } = useOrganizationOperation();
  const [details, setDetails] = useState<Details>({ state: "loading" });
  const [confirmation, setConfirmation] = useState<Decision | null>(null);
  const [reasons, setReasons] = useState<Record<Decision, string>>({ suspend: "", reactivate: "" });
  const [reasonError, setReasonError] = useState<string>();
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async (current: () => boolean, afterDecision = false) => {
    if (!afterDecision) setDetails({ state: "loading" });
    try {
      const result = await getAdminOrganization(id);
      if (!current()) return null;
      if (result.id !== id) throw new Error("Unexpected organization ID.");
      setDetails({ state: "ready", value: result });
      return result;
    } catch (error) {
      if (!current()) return null;
      const status = organizationErrorStatus(error);
      if (status === 403) throw error;
      if (status === 404 || status === 400) setDetails({ state: "unavailable" });
      else if (afterDecision && (status === undefined || status >= 500)) {
        setNotice("The decision succeeded, but the latest organization details could not be loaded.");
      } else {
        setDetails({ state: "error", message: status === 401 ? "Your session could not be verified." : "Organization details could not be loaded." });
      }
      return null;
    }
  }, [id]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void run(load));
    return () => window.cancelAnimationFrame(frame);
  }, [load, run]);

  const organization = details.state === "ready" ? details.value : null;
  const action = organization?.status === "ACTIVE" ? "suspend" : "reactivate";

  function prepare(decision: Decision) {
    void run(async (current) => {
      setConfirmation(null);
      setReasonError(undefined);
      setNotice(null);
      setSuccess(null);
      const fresh = await load(current);
      if (!fresh || !current()) return;
      if (fresh.status !== decisions[decision].expected) {
        setNotice("The organization status changed. Review the latest status before making a decision.");
        return;
      }
      setConfirmation(decision);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || denied || !confirmation || organization?.status !== decisions[confirmation].expected) return;
    const decision = confirmation;
    const parsed = organizationReasonSchema.safeParse(reasons[decision]);
    if (!parsed.success) {
      setReasonError(parsed.error.issues[0]?.message);
      return;
    }
    void run(async (current) => {
      setReasonError(undefined);
      try {
        const mutate = decision === "suspend" ? suspendOrganization : reactivateOrganization;
        const result = await mutate(id, { reason: parsed.data });
        if (!current()) return;
        if (result.id !== id || result.status === decisions[decision].expected) throw new Error("Unexpected organization response.");
        setDetails({ state: "ready", value: result });
        setConfirmation(null);
        setReasons((previous) => ({ ...previous, [decision]: "" }));
        setSuccess(decisions[decision].success);
      } catch (error) {
        if (!current()) return;
        const status = organizationErrorStatus(error);
        if (status === 400) {
          setReasonError("The reason was not accepted. Check it and try again.");
          return;
        }
        setConfirmation(null);
        if (status === 403) throw error;
        if (status === 404) { setDetails({ state: "unavailable" }); return; }
        setNotice(status === 409
          ? "The decision conflicts with the current status. Review the latest details before confirming again."
          : status === 401
            ? "The decision was not retried after session verification. Review the latest details before confirming again."
            : "The decision could not be confirmed. Review the latest details before confirming again.");
        await load(current);
        return;
      }
      await load(current, true);
    });
  }

  if (denied) return <OrganizationAccessDenied busy={busy} retry={() => void retryAccess(load)} />;

  return <section className="mt-4 max-w-4xl space-y-5" aria-labelledby="organization-heading">
    <h1 id="organization-heading" className="wrap-break-word text-2xl font-semibold">{organization?.name ?? "Organization details"}</h1>
    {notice && <DiaryError message={notice} />}
    {success && <p role="status" className="text-sm text-green-700">{success}</p>}
    {details.state === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading organization...</p>}
    {details.state === "unavailable" && <DiaryError message="This organization is unavailable." />}
    {details.state === "error" && <div className="space-y-3">
      <DiaryError message={details.message} />
      <Button disabled={busy} onClick={() => void run(load)}>Retry details</Button>
    </div>}
    {organization && <>
      <OrganizationFields organization={organization} />
      <OrganizationHistory key={`${id}:${organization.updatedAt}`} id={id} />
      <div className="flex flex-wrap gap-3 border-t border-border pt-5">
        <Link className="inline-flex items-center px-2 text-sm font-medium underline underline-offset-4"
          href={`${organizationAdminPath}/${id}/invitations`}>Invitations</Link>
        {organization.status === "ACTIVE" && <Link className="inline-flex items-center px-2 text-sm font-medium underline underline-offset-4"
          href={`${organizationAdminPath}/${id}/members`}>Members</Link>}
        <Button disabled={busy || !!confirmation} onClick={() => prepare(action)}>{decisions[action].label}</Button>
        <Button className="border border-border bg-card text-foreground" disabled={busy || !!confirmation} onClick={() => {
          setNotice(null);
          void run(load);
        }}>Refresh details</Button>
      </div>
      {confirmation && <Confirmation action={confirmation} organization={organization} busy={busy} reason={reasons[confirmation]}
        error={reasonError} onCancel={() => setConfirmation(null)} onSubmit={submit} onChange={(reason) => {
          setReasons((previous) => ({ ...previous, [confirmation]: reason }));
          setReasonError(undefined);
        }} />}
    </>}
  </section>;
}

export default function OrganizationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const normalizedId = isOrganizationId(id) ? id.toLowerCase() : null;
  return <>
    <Link className="text-sm font-medium underline underline-offset-4" href={organizationAdminPath}>Back to organizations</Link>
    {normalizedId ? <OrganizationDetail key={normalizedId} id={normalizedId} /> : <p role="alert" className="mt-4">This organization is unavailable.</p>}
  </>;
}

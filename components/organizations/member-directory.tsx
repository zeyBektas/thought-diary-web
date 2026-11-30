"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { OrganizationDate, organizationErrorStatus } from "@/components/admin/organization-controls";
import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/auth/form-field";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import { getAdminOrganization, isOrganizationId } from "@/lib/api/admin-organizations";
import { admitOrganizationMember, changeOrganizationPermission, decideOrganizationMembership, getOrganizationMembership, listMyOrganizationMemberships,
  listOrganizationMembers } from "@/lib/api/organizations";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import { forbiddenMessages, membershipConflictCode, membershipConflictMessage, permissionChangeOutcome, scopedForbiddenReason,
  type ForbiddenReason } from "@/lib/organizations/governance";
import { organizationReasonSchema } from "@/schemas/admin-organization";
import type { DirectoryMembership, MembershipEpisode, MembershipStatus, ValidatedOrganizationContext } from "@/types/organizations";
import { MembershipConfirmation } from "./membership-confirmation";
import { useOrganizationContext } from "./organization-context-provider";
import { OrganizationSelector } from "./organization-selector";
import { useMembershipOperation, type MembershipOperation } from "./use-membership-operation";

type Decision = "suspend" | "remove" | "promote" | "demote";
type Confirmation = { action: Decision; member: DirectoryMembership };
type Notice = { kind: "success" | "info" | "error"; text: string; staffing?: boolean };
type Unavailable = ForbiddenReason;
type Roster = { phase: "loading" | "error" | "suspended" } | {
  phase: "ready"; organization: { name: string }; members: DirectoryMembership[];
};

const statuses: Record<MembershipStatus, string> = { ACTIVE: "Active", SUSPENDED: "Suspended", LEFT: "Left", REMOVED: "Removed" };
const labels = { suspend: "Suspend", remove: "Remove", promote: "Promote", demote: "Demote" };
const secondary = "border border-border bg-card px-3 text-foreground";
const lifecycleImpact = "This revokes organization-scoped relationships and diary-sharing grants involving this member. Independent relationships and those in other organizations are not changed.";
const impacts: Record<Decision, string> = {
  suspend: `This suspends the membership. ${lifecycleImpact}`,
  remove: `This ends the membership. ${lifecycleImpact}`,
  promote: "This assigns Organization Admin privileges in this organization. It does not grant access to diary content or change relationships or diary-sharing grants.",
  demote: "The membership stays active and its permission changes to Member. Relationships and diary-sharing grants are unchanged.",
};

function canDecide(member: MembershipEpisode, platform: boolean, action: Decision) {
  if (action === "promote" || action === "demote") {
    return platform && member.status === "ACTIVE" && member.acceptedAt !== null &&
      member.permission === (action === "promote" ? "MEMBER" : "ORG_ADMIN");
  }
  if (!platform && member.permission === "ORG_ADMIN") return false;
  return member.status === "ACTIVE" || (action === "remove" && member.status === "SUSPENDED");
}

function nameOf(member: DirectoryMembership) {
  return `${member.user.firstName} ${member.user.lastName}`.trim();
}

function MemberRow({ member, platform, pending, prepare }: {
  member: DirectoryMembership; platform: boolean; pending: boolean; prepare: (action: Decision, member: DirectoryMembership) => void;
}) {
  const name = nameOf(member);
  return <li className="grid min-w-0 gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] sm:items-start">
    <div className="min-w-0 wrap-break-word">
      <h2 className="font-medium">{name}</h2>
      {member.user.username && <p className="text-sm text-muted-foreground">@{member.user.username}</p>}
    </div>
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <div><dt className="text-muted-foreground">Status</dt><dd className="font-medium">{statuses[member.status]}</dd></div>
      <div><dt className="text-muted-foreground">Permission</dt><dd>{member.permission === "ORG_ADMIN" ? "Organization Admin" : "Member"}</dd></div>
      <div><dt className="text-muted-foreground">Joined</dt><dd><OrganizationDate value={member.joinedAt} /></dd></div>
      <div><dt className="text-muted-foreground">Acceptance</dt><dd>{member.acceptedAt ? <OrganizationDate value={member.acceptedAt} /> : "Unaccepted"}</dd></div>
      {member.leftAt && <div><dt className="text-muted-foreground">Left on</dt><dd><OrganizationDate value={member.leftAt} /></dd></div>}
      {member.removedAt && <div><dt className="text-muted-foreground">Removed on</dt><dd><OrganizationDate value={member.removedAt} /></dd></div>}
    </dl>
    <div className="flex flex-wrap gap-2">
      {(["suspend", "remove", "promote", "demote"] as const).filter((action) => canDecide(member, platform, action)).map((action) =>
        <Button key={action} className={secondary} aria-label={`${labels[action]} ${name}`} disabled={pending}
          onClick={() => prepare(action, member)}>{labels[action]}</Button>)}
      {platform && <Link prefetch={false} className="self-center text-sm font-medium underline underline-offset-4"
        aria-label={`View history for ${name}, episode ${member.id}`}
        href={`/admin/organizations/${member.organizationId}/members/${member.id}/history`}>History</Link>}
    </div>
  </li>;
}

function Directory({ id, platform, context, block, report, drafts }: {
  id: string;
  platform: boolean;
  context: ValidatedOrganizationContext | null;
  block: (problem: Unavailable) => void;
  report: (notice: Notice | null) => void;
  drafts: Map<string, string>;
}) {
  const { currentUser } = useAuth();
  const model = useOrganizationContext();
  const isCurrentContext = model?.isCurrentContext;
  const checkContext = useCallback(() => platform || !!(context && isCurrentContext?.(context)), [platform, context, isCurrentContext]);
  const { run, pending } = useMembershipOperation(platform, checkContext);
  const [roster, setRoster] = useState<Roster>({ phase: "loading" });
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [admission, setAdmission] = useState({ userId: "", reason: "" });
  const [admissionErrors, setAdmissionErrors] = useState<{ userId?: string; reason?: string }>({});
  const admissionId = useId();

  // A 403 alone does not say why. Re-read state the caller may still see to choose a truthful message:
  // the Platform Admin organization record, or the caller's own discovery episodes for scoped access.
  const explainForbidden = useCallback(async ({ current, signal }: MembershipOperation) => {
    let reason: ForbiddenReason = "unknown";
    try {
      if (platform) {
        const organization = await getAdminOrganization(id, signal);
        if (organization.id === id) reason = organization.status === "SUSPENDED" ? "suspended" : "unknown";
      } else if (context && currentUser) {
        const episodes = await listMyOrganizationMemberships(signal);
        if (Array.isArray(episodes)) reason = scopedForbiddenReason(episodes, {
          userId: currentUser.userId, organizationId: id, membershipId: context.membership.id, permission: "ORG_ADMIN",
        });
      }
    } catch (error) {
      const status = organizationErrorStatus(error);
      // Only the Platform Admin read can itself be refused; that means the global authority is gone.
      if (platform && status === 403) reason = "access-lost";
      else if (status === 404) reason = "unavailable";
    }
    if (current()) block(reason);
  }, [block, context, currentUser, id, platform]);

  const load = useCallback(async ({ current, signal }: MembershipOperation) => {
    if (!current()) return;
    setConfirmation(null);
    setRoster({ phase: "loading" });
    try {
      const organization = platform ? await getAdminOrganization(id, signal) : context?.organization;
      if (!current()) return;
      if (!organization || organization.id !== id) { block("unavailable"); return; }
      if (organization.status !== "ACTIVE") { setRoster({ phase: "suspended" }); return; }
      const members = await listOrganizationMembers(id, signal);
      if (!current()) return;
      if (!Array.isArray(members) || members.some((member) => member.organizationId !== id)) throw new Error("Unexpected roster.");
      setRoster({ phase: "ready", organization, members });
    } catch (error) {
      if (!current()) return;
      const status = organizationErrorStatus(error);
      if (status === 403) await explainForbidden({ current, signal });
      else if (status === 404) block("unavailable");
      else setRoster({ phase: "error" });
    }
  }, [block, context, explainForbidden, id, platform]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void run(load));
    return () => window.cancelAnimationFrame(frame);
  }, [run, load]);

  const draftKey = (action: Decision, member: DirectoryMembership) => `${context?.membership.id ?? "platform"}:${member.id}:${action}`;

  async function recover(operation: MembershipOperation, target: DirectoryMembership, error: unknown) {
    const status = organizationErrorStatus(error);
    setConfirmation(null);
    setRoster({ phase: "loading" });
    if (status === 403) { await explainForbidden(operation); return; }
    report({ kind: "error", staffing: membershipConflictCode(error) === "LAST_EFFECTIVE_ORG_ADMIN",
      text: membershipConflictMessage(error) ?? (status === 404 ? "This membership episode is unavailable."
      : status === 409 ? "The membership changed. Review its latest status before confirming again."
      : "The result could not be confirmed. Review the latest membership before confirming again.") });
    if (status !== 404) {
      try {
        await getOrganizationMembership(id, target.id, operation.signal);
      } catch (readError) {
        if (operation.current() && organizationErrorStatus(readError) === 403) { await explainForbidden(operation); return; }
      }
    }
    if (!operation.current()) return;
    if (context && model) await model.refreshMemberships(); // The new context generation reloads the roster.
    else {
      if (target.userId === currentUser?.userId) void model?.refreshMemberships();
      await load(operation);
    }
  }

  function prepare(action: Decision, member: DirectoryMembership) {
    if (!canDecide(member, platform, action)) return;
    void run(async (operation) => {
      report(null);
      setReasonError(undefined);
      try {
        const fresh = await getOrganizationMembership(id, member.id, operation.signal);
        if (!operation.current()) return;
        if (fresh.id !== member.id || fresh.organizationId !== id || fresh.userId !== member.userId ||
            fresh.status !== member.status || fresh.permission !== member.permission || !canDecide(fresh, platform, action)) {
          report({ kind: "error", text: "The membership changed. Review the latest roster before making a decision." });
          await load(operation);
          return;
        }
        setReason(drafts.get(draftKey(action, member)) ?? "");
        setConfirmation({ action, member: fresh });
      } catch (error) {
        if (!operation.current()) return;
        const status = organizationErrorStatus(error);
        if (status === 403) await explainForbidden(operation);
        else if (status === 404) await recover(operation, member, error);
        else report({ kind: "error", text: "The current membership could not be verified. Try again before making a decision." });
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation || pending) return;
    const { action, member } = confirmation;
    const parsed = organizationReasonSchema.safeParse(reason);
    if (!parsed.success) { setReasonError(parsed.error.issues[0]?.message); return; }
    void run(async (operation) => {
      setReasonError(undefined);
      const nextPermission = action === "promote" ? "ORG_ADMIN" : action === "demote" ? "MEMBER" : null;
      let outcome: "changed" | "unchanged" = "changed";
      try {
        const decision = { reason: parsed.data, expectedRevision: member.revision };
        if (nextPermission) {
          const result = await changeOrganizationPermission(id, member.id, { ...decision, permission: nextPermission });
          if (!operation.current()) return;
          outcome = permissionChangeOutcome(member, nextPermission, result);
        } else {
          const result = await decideOrganizationMembership(id, member.id, action as "suspend" | "remove", decision);
          if (!operation.current()) return;
          if (result.id !== member.id || result.organizationId !== id || result.userId !== member.userId ||
              result.revision !== member.revision + 1 ||
              result.status !== (action === "suspend" ? "SUSPENDED" : "REMOVED")) throw new Error("Unexpected membership transition.");
        }
      } catch (error) {
        if (!operation.current()) return;
        if (organizationErrorStatus(error) === 400) { setReasonError("The reason was not accepted. Check it and try again."); return; }
        await recover(operation, member, error);
        return;
      }
      drafts.delete(draftKey(action, member));
      setConfirmation(null);
      const permissionLabel = nextPermission === "ORG_ADMIN" ? "Organization Admin" : "Member";
      report(outcome === "unchanged"
        ? { kind: "info", text: `No change was made. This membership already has ${permissionLabel} permission.` }
        : { kind: "success", text: nextPermission
          ? `Membership permission changed to ${permissionLabel}. Membership remains active.`
          : `Membership ${action === "suspend" ? "suspended" : "removed"}. Organization-scoped relationships and grants were revoked.` });
      if (member.userId === currentUser?.userId && model) {
        const selection = model.selection;
        if (!nextPermission && selection.phase === "active" && selection.context.membership.id === member.id && model.isCurrentContext(selection.context)) {
          model.clearOrganization();
        }
        void model.refreshMemberships();
      }
      await load(operation);
    });
  }

  function submitAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!platform || pending || roster.phase !== "ready") return;
    const userId = admission.userId.trim().toLowerCase();
    const parsed = organizationReasonSchema.safeParse(admission.reason);
    const errors = {
      userId: isOrganizationId(userId) ? undefined : "Enter a valid user UUID.",
      reason: parsed.success ? undefined : parsed.error.issues[0]?.message,
    };
    setAdmissionErrors(errors);
    if (errors.userId || !parsed.success) return;
    void run(async (operation) => {
      report(null);
      try {
        const member = await admitOrganizationMember(id, { userId, reason: parsed.data });
        if (!operation.current()) return;
        if (member.organizationId !== id || member.userId !== userId || member.status !== "ACTIVE" ||
            member.permission !== "MEMBER" || !member.acceptedAt || member.revision !== 1) throw new Error("Unexpected admission response.");
      } catch (error) {
        if (!operation.current()) return;
        const status = organizationErrorStatus(error);
        if (status === 403) { await explainForbidden(operation); return; }
        if (status === 400) { setAdmissionErrors({ reason: "Check the user UUID and reason." }); return; }
        report({ kind: "error", text: membershipConflictMessage(error) ?? (status === 404
          ? "The organization or an eligible active account could not be found."
          : "Admission could not be confirmed. Check the refreshed roster before trying again.") });
        if (status === 404 || status === 409 || !status || status >= 500) await load(operation);
        return;
      }
      setAdmission({ userId: "", reason: "" });
      report({ kind: "success", text: "User admitted as an active Member." });
      if (userId === currentUser?.userId) void model?.refreshMemberships();
      await load(operation);
    });
  }

  return <>
    {roster.phase === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading members...</p>}
    {roster.phase === "error" && <DiaryError message="Members could not be loaded. Try again." />}
    {roster.phase === "suspended" && <>
      <DiaryError message="This organization's member directory is unavailable while the organization is suspended." />
      <p className="text-sm text-muted-foreground">Previously saved episode history links still work.</p>
    </>}
    {roster.phase === "ready" && <>
      <p className="wrap-break-word font-medium">{roster.organization.name}</p>
      {platform && <form className="max-w-xl space-y-3 border-y border-border py-4" aria-labelledby={`${admissionId}-heading`}
        noValidate onSubmit={submitAdmission}>
        <h2 id={`${admissionId}-heading`} className="font-semibold">Direct admission</h2>
        <p className="text-sm text-muted-foreground">Admission creates an immediately accepted Member episode. It does not assign Organization Admin permission or grant diary access.</p>
        <FormField id={`${admissionId}-user`} label="User UUID" required disabled={pending} value={admission.userId} error={admissionErrors.userId}
          onChange={(event) => { setAdmission({ ...admission, userId: event.target.value }); setAdmissionErrors({ ...admissionErrors, userId: undefined }); }} />
        <FormField id={`${admissionId}-reason`} label="Admission reason" required disabled={pending} value={admission.reason} error={admissionErrors.reason}
          onChange={(event) => { setAdmission({ ...admission, reason: event.target.value }); setAdmissionErrors({ ...admissionErrors, reason: undefined }); }} />
        <p className="text-sm text-muted-foreground">Do not include email addresses, secrets, or diary details.</p>
        <Button type="submit" disabled={pending}>Admit member</Button>
      </form>}
      {roster.members.length === 0
        ? <p className="text-sm text-muted-foreground">There are no membership episodes.</p>
        : <ul aria-label="Membership episodes" className="divide-y divide-border border-y border-border">
          {roster.members.map((member) => <MemberRow key={member.id} member={member} platform={platform} pending={pending} prepare={prepare} />)}
        </ul>}
    </>}
    {roster.phase !== "loading" && <Button className={secondary} disabled={pending} onClick={() => void run(load)}>
      {roster.phase === "error" ? "Retry members" : "Refresh members"}
    </Button>}
    {confirmation && <MembershipConfirmation action={confirmation.action} impact={impacts[confirmation.action]} pending={pending}
      title={`${labels[confirmation.action]} ${nameOf(confirmation.member)}`} status={statuses[confirmation.member.status]}
      reason={reason} reasonError={reasonError} onCancel={() => setConfirmation(null)} onSubmit={submit} onChange={(value) => {
        drafts.set(draftKey(confirmation.action, confirmation.member), value);
        setReason(value);
        setReasonError(undefined);
      }} />}
  </>;
}

function MembersWorkspace({ id, platform }: { id: string; platform: boolean }) {
  const { retryIdentity } = useAuth();
  const model = useOrganizationContext();
  const refreshMemberships = model?.refreshMemberships;
  const [blocked, setBlocked] = useState<Unavailable | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [drafts] = useState(() => new Map<string, string>());
  const retrying = useRef(false);
  const context = model?.selection.phase === "active" ? model.selection.context : null;
  const matching = context?.organization.id === id && context.membership.organizationId === id &&
    context.membership.status === "ACTIVE" && context.membership.acceptedAt !== null && context.membership.permission === "ORG_ADMIN";
  const checking = model?.selection.phase === "discovering" || model?.selection.phase === "validating";

  const block = useCallback((problem: Unavailable) => {
    setBlocked(problem);
    void refreshMemberships?.();
  }, [refreshMemberships]);

  async function retry() {
    if (retrying.current) return;
    retrying.current = true;
    try {
      if (platform) await retryIdentity();
      else await refreshMemberships?.();
      setBlocked(null);
    } finally {
      retrying.current = false;
    }
  }

  return <section className="max-w-5xl space-y-4" aria-labelledby="members-heading">
    <Link className="text-sm font-medium underline underline-offset-4" href={platform ? `/admin/organizations/${id}` : "/dashboard"}>
      {platform ? "Back to organization" : "Back to dashboard"}
    </Link>
    <h1 id="members-heading" className="text-2xl font-semibold">Organization members</h1>
    {!platform && <OrganizationSelector />}
    {notice?.kind === "success" && <p role="status" className="text-sm text-green-700">{notice.text}</p>}
    {notice?.kind === "info" && <p role="status" className="text-sm text-foreground">{notice.text}</p>}
    {notice?.kind === "error" && <DiaryError message={notice.text} />}
    {notice?.staffing && <Link className="text-sm font-medium underline underline-offset-4"
      href={platform ? `/admin/organizations/${id}/members` : `/organizations/${id}/members`}>Back to member directory to assign a replacement</Link>}
    {blocked ? <>
      <DiaryError message={forbiddenMessages[blocked]} />
      <Button className={secondary} disabled={!platform && checking} onClick={() => void retry()}>Retry member access</Button>
    </> : platform || matching ? <Directory key={platform ? "global" : context?.generation} id={id} platform={platform}
      context={platform ? null : context} report={setNotice} block={block} drafts={drafts} />
      : checking ? <p role="status" className="text-sm text-muted-foreground">Checking organization permissions...</p>
      : <DiaryError message="Select a validated organization where you are an active Organization Admin to view its directory." />}
  </section>;
}

export function OrganizationMembers({ id, platform = false }: { id: string; platform?: boolean }) {
  const { currentUser, sessionGeneration, identityRevision } = useAuth();
  if (!isOrganizationId(id)) return <DiaryError message="This organization is unavailable." />;
  const normalizedId = id.toLowerCase();
  if (platform && !isPlatformAdmin(currentUser)) return <DiaryError message="You do not have access to this member directory." />;
  return <MembersWorkspace key={`${normalizedId}:${currentUser?.userId}:${sessionGeneration}:${identityRevision}`} id={normalizedId} platform={platform} />;
}

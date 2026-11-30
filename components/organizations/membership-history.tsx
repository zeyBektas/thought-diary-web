"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { OrganizationDate, organizationErrorStatus } from "@/components/admin/organization-controls";
import { useAuth } from "@/components/auth/auth-provider";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import { isOrganizationId } from "@/lib/api/admin-organizations";
import { getMembershipHistory } from "@/lib/api/organizations";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import { organizationReasonSchema } from "@/schemas/admin-organization";
import type { MembershipHistoryEvent } from "@/types/organizations";
import { useMembershipOperation, type MembershipOperation } from "./use-membership-operation";

const actions = {
  ORGANIZATION_MEMBERSHIP_CREATED: { title: "Membership created", kind: "admission" },
  ORGANIZATION_MEMBERSHIP_SUSPENDED: { title: "Membership suspended", kind: "lifecycle" },
  ORGANIZATION_MEMBERSHIP_LEFT: { title: "Membership left", kind: "lifecycle" },
  ORGANIZATION_MEMBERSHIP_REMOVED: { title: "Membership removed", kind: "lifecycle" },
  ORGANIZATION_ADMIN_ASSIGNED: { title: "Organization Admin assigned", kind: "permission" },
  ORGANIZATION_ADMIN_REVOKED: { title: "Organization Admin revoked", kind: "permission" },
  ORGANIZATION_ADMIN_ACCOUNT_INEFFECTIVE: { title: "Organization Admin account became ineffective", kind: "staffing" },
  ORGANIZATION_MEMBERSHIP_HISTORY_VIEWED: { title: "History viewed", kind: "view" },
} as const;

const states = {
  ACTIVE: "Active", SUSPENDED: "Suspended", LEFT: "Left", REMOVED: "Removed",
  MEMBER: "Member", ORG_ADMIN: "Organization Admin", EFFECTIVE: "Effective", INEFFECTIVE: "Ineffective",
};

function stateLabel(value: unknown, allowed: string[]) {
  return typeof value === "string" && allowed.includes(value) ? states[value as keyof typeof states] : undefined;
}

function historyReason(value: unknown) {
  const parsed = organizationReasonSchema.safeParse(value);
  if (!parsed.success) return undefined;
  // Reasons are free text. Hide common credential, identifier and email formats rather than echoing them.
  if (/@|\bbearer\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|[\w+/-]{32}/i.test(parsed.data)) return "Withheld";
  return parsed.data;
}

function details(event: MembershipHistoryEvent, kind: string) {
  if (!event.metadata || typeof event.metadata !== "object" || Array.isArray(event.metadata)) return [];
  const data = event.metadata;
  const entries: [string, string | number | undefined][] = [];
  const lifecycle = ["ACTIVE", "SUSPENDED", "LEFT", "REMOVED"];
  const permissions = ["MEMBER", "ORG_ADMIN"];
  const allowed = kind === "permission" ? permissions : kind === "staffing" ? ["EFFECTIVE", "INEFFECTIVE"] : lifecycle;
  if (kind !== "view") {
    entries.push(["Previous state", kind === "admission" && data.from === null ? "None" : stateLabel(data.from, allowed)]);
    entries.push(["New state", stateLabel(data.to, allowed)]);
    if (typeof data.revision === "number" && Number.isSafeInteger(data.revision) && data.revision > 0) entries.push(["Revision", data.revision]);
  }
  const authority = data.authority === "PLATFORM_ADMIN" ? "Platform Admin"
    : data.authority === "ORG_ADMIN" ? "Organization Admin" : data.authority === "SELF" ? "Membership holder" : undefined;
  entries.push(["Authority", authority]);
  if (kind === "admission") entries.push(["Initial permission", stateLabel(data.permission, permissions)]);
  if (kind === "admission" || kind === "lifecycle" || kind === "permission") entries.push(["Reason", historyReason(data.reason)]);
  if (kind === "lifecycle") {
    for (const [key, label] of [["revokedRelationshipCount", "Relationships revoked"], ["revokedGrantCount", "Grants revoked"]]) {
      const count = data[key];
      if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) entries.push([label, count]);
    }
  }
  if (kind === "staffing") {
    entries.push(["Cause", data.cause === "SUSPENDED" ? "Account suspended" : data.cause === "DELETED" ? "Account deleted" : undefined]);
    if (typeof data.lastEffectiveAdmin === "boolean") entries.push(["Was the last effective Organization Admin", data.lastEffectiveAdmin ? "Yes" : "No"]);
  }
  return entries.filter(([, value]) => value !== undefined);
}

function HistoryRow({ event }: { event: MembershipHistoryEvent }) {
  const action = Object.hasOwn(actions, event.action) ? actions[event.action as keyof typeof actions] : undefined;
  return <li className="space-y-2 py-4">
    <h2 className="font-medium">{action?.title ?? "Unrecognized membership event"}</h2>
    <dl className="grid gap-2 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Time</dt><dd><OrganizationDate value={event.createdAt} showTime /></dd></div>
      {isOrganizationId(event.actorUserId) && <div><dt className="text-muted-foreground">Actor ID</dt><dd className="wrap-break-word">{event.actorUserId}</dd></div>}
      {event.result === "SUCCESS" && <div><dt className="text-muted-foreground">Result</dt><dd>Success</dd></div>}
      {action && details(event, action.kind).map(([label, value]) =>
        <div className="min-w-0" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="wrap-break-word">{value}</dd></div>)}
    </dl>
  </li>;
}

type HistoryState = { phase: "loading" | "forbidden" | "missing" | "error" } | { phase: "ready"; events: MembershipHistoryEvent[] };

function EpisodeHistory({ organizationId, membershipId }: { organizationId: string; membershipId: string }) {
  const { run, pending } = useMembershipOperation(true);
  const [history, setHistory] = useState<HistoryState>({ phase: "loading" });
  const load = useCallback(async ({ current, signal }: MembershipOperation) => {
    setHistory({ phase: "loading" });
    try {
      const events = await getMembershipHistory(organizationId, membershipId, signal);
      if (!current()) return;
      if (!Array.isArray(events) || events.some((event) => event?.organizationId !== organizationId || event.targetId !== membershipId)) {
        throw new Error("Unexpected history scope.");
      }
      setHistory({ phase: "ready", events });
    } catch (error) {
      if (!current()) return;
      const status = organizationErrorStatus(error);
      setHistory({ phase: status === 403 ? "forbidden" : status === 404 ? "missing" : "error" });
    }
  }, [organizationId, membershipId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void run(load));
    return () => window.cancelAnimationFrame(frame);
  }, [load, run]);

  return <section aria-labelledby="history-heading" className="max-w-3xl space-y-4">
    <Link className="text-sm font-medium underline underline-offset-4" href={"/admin/organizations/" + organizationId + "/members"}>Back to members</Link>
    <h1 id="history-heading" className="text-2xl font-semibold">Membership history</h1>
    <p className="wrap-break-word text-sm text-muted-foreground">Episode: {membershipId}</p>
    {history.phase === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading membership history...</p>}
    {history.phase === "forbidden" && <DiaryError message="You do not have access to this membership history." />}
    {history.phase === "missing" && <DiaryError message="This membership episode is unavailable." />}
    {history.phase === "error" && <>
      <DiaryError message="Membership history could not be loaded." />
      <Button disabled={pending} onClick={() => void run(load)}>Retry history</Button>
    </>}
    {history.phase === "ready" && (history.events.length === 0
      ? <p>No history was recorded for this episode.</p>
      : <ol className="divide-y divide-border border-y border-border" aria-label="Membership events">
        {history.events.map((event) => <HistoryRow key={event.id} event={event} />)}
      </ol>)}
  </section>;
}

export function MembershipHistory({ organizationId, membershipId }: { organizationId: string; membershipId: string }) {
  const { currentUser, sessionGeneration, identityRevision } = useAuth();
  if (!isPlatformAdmin(currentUser)) return <DiaryError message="You do not have access to this membership history." />;
  if (!isOrganizationId(organizationId) || !isOrganizationId(membershipId)) return <DiaryError message="This membership episode is unavailable." />;
  const id = organizationId.toLowerCase();
  const episodeId = membershipId.toLowerCase();
  return <EpisodeHistory key={[id, episodeId, currentUser?.userId, sessionGeneration, identityRevision].join(":")}
    organizationId={id} membershipId={episodeId} />;
}

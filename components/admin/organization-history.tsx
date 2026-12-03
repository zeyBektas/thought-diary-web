"use client";

import { useCallback, useEffect, useState } from "react";
import { OrganizationDate, organizationErrorStatus } from "@/components/admin/organization-controls";
import { Button } from "@/components/ui/button";
import { getOrganizationHistory } from "@/lib/api/admin-organizations";
import type { OrganizationHistoryEvent } from "@/types/admin-organizations";
import { useMembershipOperation, type MembershipOperation } from "@/components/organizations/use-membership-operation";

const labels = { ORGANIZATION_CREATED: "Organization created", ORGANIZATION_SUSPENDED: "Organization suspended", ORGANIZATION_REACTIVATED: "Organization reactivated" };
type History = { state: "loading" | "error" | "denied" } | { state: "ready"; events: OrganizationHistoryEvent[] };

export function OrganizationHistory({ id }: { id: string }) {
  const [history, setHistory] = useState<History>({ state: "loading" });
  const { run, pending } = useMembershipOperation(true);
  const load = useCallback(async ({ current, signal }: MembershipOperation) => {
    try {
      const events = await getOrganizationHistory(id, signal);
      if (!current()) return;
      if (!Array.isArray(events) || events.some((event) => !Object.hasOwn(labels, event.action))) throw new Error("Unexpected history response.");
      setHistory({ state: "ready", events });
    } catch (error) {
      if (current()) setHistory({ state: organizationErrorStatus(error) === 403 ? "denied" : "error" });
    }
  }, [id]);
  useEffect(() => { const frame = window.requestAnimationFrame(() => void run(load)); return () => window.cancelAnimationFrame(frame); }, [run, load]);
  return <section aria-labelledby="organization-history-heading" className="space-y-3 border-t border-border pt-5">
    <h2 id="organization-history-heading" className="text-lg font-semibold">Lifecycle history</h2>
    {history.state === "loading" && <p role="status">Loading lifecycle history…</p>}
    {history.state === "denied" && <p role="alert">You do not have permission to view lifecycle history.</p>}
    {history.state === "error" && <p role="alert">Lifecycle history could not be loaded.</p>}
    {history.state === "ready" && (history.events.length === 0 ? <p>No lifecycle events recorded.</p> : <ol className="divide-y divide-border">
      {history.events.map((event) => <li key={event.id} className="space-y-1 py-3 text-sm"><p className="font-medium">{labels[event.action]}</p>
        <p><OrganizationDate value={event.createdAt} showTime /> · Actor ID: {event.actorUserId}</p>
        {event.reason && <p className="whitespace-pre-wrap wrap-break-word">Reason: {event.reason}</p>}</li>)}
    </ol>)}
    <Button disabled={pending} onClick={() => void run(load)}>Refresh history</Button>
  </section>;
}

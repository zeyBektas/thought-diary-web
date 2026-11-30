"use client";

import { useCallback, useState, type FormEvent } from "react";
import { organizationErrorStatus } from "@/components/admin/organization-controls";
import { Button } from "@/components/ui/button";
import { leaveOrganizationMembership, listMyOrganizationMemberships } from "@/lib/api/organizations";
import { eligibleOrganizationMemberships } from "@/lib/organizations/memberships";
import { membershipConflictCode, membershipConflictMessage, scopedForbiddenReason, type ForbiddenReason } from "@/lib/organizations/governance";
import type { ValidatedOrganizationContext } from "@/types/organizations";
import { MembershipConfirmation } from "./membership-confirmation";
import { useOrganizationContext } from "./organization-context-provider";
import { useMembershipOperation } from "./use-membership-operation";

export type LeaveNotice = { success: boolean; text: string };

const leaveForbidden: Record<ForbiddenReason, string> = {
  suspended: "You cannot leave right now. Organization operations are temporarily unavailable because this organization is suspended.",
  "access-lost": "This membership is no longer available to leave.",
  unavailable: "This organization is unavailable.",
  unknown: "Leaving was denied, and your current membership could not be confirmed.",
};

export function LeaveMembership({ context, report }: { context: ValidatedOrganizationContext; report: (notice: LeaveNotice | null) => void }) {
  const model = useOrganizationContext();
  const isCurrentContext = model?.isCurrentContext;
  const checkContext = useCallback(() => !!isCurrentContext?.(context), [context, isCurrentContext]);
  const { run, pending } = useMembershipOperation(false, checkContext);
  const [open, setOpen] = useState(false);
  const { membership, organization } = context;
  const scope = { userId: membership.userId, organizationId: organization.id, membershipId: membership.id };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || pending || !model) return;
    void run(async ({ current, signal }) => {
      try {
        const episodes = await listMyOrganizationMemberships(signal);
        if (!current()) return;
        const latest = eligibleOrganizationMemberships(episodes, membership.userId).find((item) => item.organizationId === organization.id);
        if (latest?.id !== membership.id || latest.revision !== membership.revision) {
          setOpen(false);
          const suspended = scopedForbiddenReason(episodes, scope) === "suspended";
          report({ success: false, text: suspended ? leaveForbidden.suspended
            : "Your membership changed. Review your current organization before confirming again." });
          await model.refreshMemberships();
          return;
        }
        const result = await leaveOrganizationMembership(organization.id, { membershipId: membership.id, expectedRevision: membership.revision });
        if (!current()) return;
        if (result.id !== membership.id || result.userId !== membership.userId || result.organizationId !== organization.id ||
            result.status !== "LEFT" || result.revision !== membership.revision + 1 || !result.leftAt) throw new Error("Unexpected leave response.");
      } catch (error) {
        if (!current()) return;
        const status = organizationErrorStatus(error);
        setOpen(false);
        if (membershipConflictCode(error) === "LAST_EFFECTIVE_ORG_ADMIN") {
          report({ success: false, text: "Another effective Organization Admin must be assigned before you can leave." });
          return;
        }
        let text = membershipConflictMessage(error) ?? (status === 404 ? "This membership is no longer available to leave."
          : "Leaving could not be confirmed. Check your current membership before trying again.");
        if (status === 403) {
          // Explain the refusal from a fresh read of the caller's own episodes; never guess from the 403.
          let reason: ForbiddenReason = "unknown";
          try {
            const episodes = await listMyOrganizationMemberships(signal);
            if (Array.isArray(episodes)) reason = scopedForbiddenReason(episodes, scope);
          } catch {
            // Keep the neutral message.
          }
          if (!current()) return;
          text = leaveForbidden[reason];
        }
        report({ success: false, text });
        await model.refreshMemberships();
        return;
      }
      model.clearOrganization();
      report({ success: true, text: "You left the organization. Your personal work is unchanged." });
      await model.refreshMemberships();
    });
  }

  return <>
    <Button className="border border-border bg-card px-3 text-foreground" disabled={pending} onClick={() => { report(null); setOpen(true); }}>
      Leave organization
    </Button>
    {open && <MembershipConfirmation action="leave" title={`Leave ${organization.name}`} pending={pending}
      impact="Leaving revokes your organization-scoped relationships and diary-sharing grants. Independent relationships and those in other organizations are not changed. Rejoining creates a new membership and does not restore what was revoked."
      onCancel={() => setOpen(false)} onSubmit={submit} />}
  </>;
}

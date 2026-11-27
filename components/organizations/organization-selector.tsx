"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { useOrganizationContext } from "./organization-context-provider";

const errors = {
  discovery: "Your organizations could not be loaded.",
  forbidden: "You no longer have access to this organization.",
  unavailable: "This organization is no longer available to you.",
  validation: "Organization access could not be verified. Try again.",
};

export function OrganizationSelector({ counselor = false }: { counselor?: boolean }) {
  const model = useOrganizationContext();
  const selectId = useId();
  if (!model || model.selection.phase === "inactive") return null;

  const { selection, choices, selectOrganization, clearOrganization, refreshMemberships } = model;
  const active = selection.phase === "active" ? selection.context.organization : null;
  const checking = selection.phase === "discovering" || selection.phase === "validating";
  const message = checking
    ? selection.phase === "discovering" ? "Loading organizations..." : "Checking organization access..."
    : active ? `Current organization: ${active.name}` : null;
  if (!choices.length && !message && selection.phase !== "error") return null;

  return <section aria-label="Organization context" className="mb-6 min-w-0 space-y-2 border-b border-border pb-4 text-sm">
    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
      {choices.length > 0 && <>
        <label className="font-medium" htmlFor={selectId}>Organization context</label>
        <select id={selectId} value={active?.id ?? (selection.phase === "personal" ? "personal" : "")}
          className="h-9 w-full max-w-xs min-w-0 rounded-lg border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
          onChange={(event) => {
            if (event.target.value === "personal") clearOrganization();
            else void selectOrganization(event.target.value);
          }}>
          <option value="" disabled>{checking ? "Checking access..." : "Choose an organization"}</option>
          <option value="personal">{counselor ? "Independent" : "Personal"}</option>
          {choices.map(({ organizationId, organization }) => <option key={organizationId} value={organizationId}>
            {active?.id === organizationId ? active.name : organization.name}
          </option>)}
        </select>
      </>}
      {(choices.length > 0 || selection.phase === "error") && (
        <Button className="border border-border bg-card px-3 text-foreground" disabled={checking}
          onClick={() => void refreshMemberships()}>{selection.phase === "error" ? "Retry organizations" : "Refresh organizations"}</Button>
      )}
    </div>
    {message && <p role="status" className="wrap-break-word text-muted-foreground">{message}</p>}
    {selection.phase === "error" && <p role="alert" className="text-red-700">{errors[selection.problem]}</p>}
  </section>;
}

"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/auth/form-field";
import { getAdminOrganization, isOrganizationId } from "@/lib/api/admin-organizations";
import { changeInvitation, createInvitation, listInvitations, type Invitation } from "@/lib/api/invitations";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import { getErrorMessage } from "@/lib/forms";
import { OrganizationSelector } from "./organization-selector";
import { useOrganizationContext } from "./organization-context-provider";
import { useMembershipOperation, type MembershipOperation } from "./use-membership-operation";

type Props = { id: string; platform?: boolean };
function Workspace({ id, platform }: { id: string; platform: boolean }) {
  const model = useOrganizationContext();
  const isCurrentContext = model?.isCurrentContext;
  const context = model?.selection.phase === "active" ? model.selection.context : null;
  const valid = platform || !!(context && context.organization.id === id && context.membership.permission === "ORG_ADMIN" && context.membership.status === "ACTIVE" && context.membership.acceptedAt && model?.isCurrentContext(context));
  const checkContext = useCallback(() => platform || !!(context && context.organization.id === id && context.membership.permission === "ORG_ADMIN" && isCurrentContext?.(context)), [platform, context, id, isCurrentContext]);
  const { run, pending } = useMembershipOperation(platform, checkContext);
  const [items, setItems] = useState<Invitation[] | null>(null);
  const [organizationActive, setOrganizationActive] = useState(!platform);
  const [email, setEmail] = useState("");
  const [type, setType] = useState<"CLIENT" | "COUNSELOR">("CLIENT");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async ({ current, signal }: MembershipOperation) => {
    try { const organization = platform ? await getAdminOrganization(id, signal) : null; if (organization && organization.id !== id) throw new Error("Unexpected organization response."); const data = await listInvitations(id, signal); if (current()) { if (!Array.isArray(data) || data.some((item) => item.organizationId !== id)) throw new Error("Unexpected organization response."); setOrganizationActive(!platform || organization?.status === "ACTIVE"); setItems(data); } }
    catch (e) { if (current()) setError(getErrorMessage(e)); }
  }, [id, platform]);
  useEffect(() => { if (!valid) return; const frame = window.requestAnimationFrame(() => void run(load)); return () => window.cancelAnimationFrame(frame); }, [valid, run, load]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || pending || !organizationActive) return;
    void run(async (op) => { setError(""); setNotice(""); try { await createInvitation(id, email.trim().toLowerCase(), type); if (!op.current()) return; setEmail(""); setNotice("Invitation created."); await load(op); } catch (e) { if (op.current()) setError(getErrorMessage(e)); } });
  }
  function change(item: Invitation, action: "resend" | "revoke") {
    if (!valid || pending || (action === "resend" && !organizationActive)) return;
    void run(async (op) => { setError(""); setNotice(""); try { await changeInvitation(id, item.id, action); if (!op.current()) return; setNotice(action === "resend" ? "Invitation resent; the original expiry is unchanged." : "Invitation cancelled."); await load(op); } catch (e) { if (op.current()) { setError(getErrorMessage(e)); await load(op); } } });
  }
  return <section className="max-w-5xl space-y-4"><h1 className="text-2xl font-semibold">Organization invitations</h1>
    {!platform && <OrganizationSelector />}
    {!valid ? <p role="status">Select this organization with an active Organization Admin membership.</p> : <>
      {error && <p role="alert" className="text-red-700">{error}</p>}{notice && <p role="status">{notice}</p>}
      {!organizationActive && items !== null && <p>Invitation creation and resending are unavailable while this organization is suspended.</p>}
      <form onSubmit={submit} className="max-w-xl space-y-3"><FormField id="invite-email" label="Email" type="email" required maxLength={254} value={email} disabled={pending || !organizationActive} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="invite-type">Invite as</label>{" "}<select id="invite-type" value={type} disabled={pending || !organizationActive} onChange={(e) => setType(e.target.value as typeof type)}><option value="CLIENT">Client</option><option value="COUNSELOR">Approved counselor</option></select>
        <p className="text-sm">Counselors must already be verified and approved. Invitations create ordinary membership only.</p><Button type="submit" disabled={pending || !organizationActive}>Send invitation</Button></form>
      {items === null ? !error && <p role="status">Loading invitations…</p> : items.length === 0 ? <p>No invitations yet.</p> : <ul className="divide-y divide-border">{items.map((item) => <li key={item.id} className="space-y-2 py-3"><p>{item.email} · {item.type === "CLIENT" ? "Client" : "Counselor"} · {item.status}</p><p>Expires: {new Date(item.expiresAt).toLocaleString()}</p>{item.status === "PENDING" && <div className="flex gap-2"><Button disabled={pending || !organizationActive} onClick={() => change(item, "resend")}>Resend</Button><Button disabled={pending} onClick={() => change(item, "revoke")}>Cancel invitation</Button></div>}</li>)}</ul>}
      <Button disabled={pending} onClick={() => void run(load)}>Refresh invitations</Button>
    </>}
  </section>;
}
export function Invitations({ id, platform = false }: Props) {
  const { currentUser, sessionGeneration, identityRevision } = useAuth();
  const model = useOrganizationContext();
  const generation = model?.selection.phase === "active" ? model.selection.context.generation : 0;
  if (!isOrganizationId(id) || (platform && !isPlatformAdmin(currentUser))) return <p role="alert">You do not have access to invitations.</p>;
  return <Workspace key={`${id}:${platform}:${currentUser?.userId}:${sessionGeneration}:${identityRevision}:${platform ? 0 : generation}`} id={id.toLowerCase()} platform={platform} />;
}

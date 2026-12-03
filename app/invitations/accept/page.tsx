"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/auth-provider";
import { AuthCard } from "@/components/auth/auth-card";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { OrganizationSelector } from "@/components/organizations/organization-selector";
import { useOrganizationContext } from "@/components/organizations/organization-context-provider";
import { login } from "@/lib/api/auth";
import { getLoginRedirect } from "@/lib/auth/redirect";
import { acceptInvitation, invitationStatus, registerInvitee, requestVerification, type InvitationStatus } from "@/lib/api/invitations";

const messages: Record<Exclude<InvitationStatus, "PENDING">, string> = {
  INVALID: "This invitation link is invalid or unavailable.", EXPIRED: "This invitation has expired.",
  REVOKED: "This invitation has been cancelled.", ACCEPTED: "This invitation has already been used.", DECLINED: "This invitation was declined.",
};

export default function InvitationPage() {
  const { isLoading, isAuthenticated, currentUser, signIn, signOut, retryIdentity } = useAuth();
  const context = useOrganizationContext();
  const token = useRef("");
  const busyRef = useRef(false);
  const [status, setStatus] = useState<InvitationStatus | "loading" | "error">("loading");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [fields, setFields] = useState({ email: "", password: "", firstName: "", lastName: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (value) token.current = value;
    window.history.replaceState(null, "", window.location.pathname);
    let active = true;
    void invitationStatus(token.current).then((result) => { if (active) setStatus(result.status); }).catch(() => { if (active) setStatus("error"); });
    // Opening another email link in this same tab can change only the hash,
    // which does not remount the page. Reload to start a fresh, isolated flow.
    const reopen = () => {
      if (new URLSearchParams(window.location.hash.slice(1)).has("token")) window.location.reload();
    };
    window.addEventListener("hashchange", reopen);
    return () => { active = false; window.removeEventListener("hashchange", reopen); };
  }, []);
  async function run(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage("");
    try { await work(); } catch { setMessage("The request could not be completed. Check your details, email verification, and invitation status, then try again."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (mode === "register") {
        if (!fields.firstName.trim() || !fields.lastName.trim() || fields.password.length < 8) { setMessage("Enter your name and a password of at least eight characters."); return; }
        const result = await registerInvitee({ token: token.current, firstName: fields.firstName, lastName: fields.lastName, password: fields.password });
        setFields((value) => ({ ...value, password: "" })); setMode("login"); setMessage(result.message);
      } else {
        const response = await login({ email: fields.email.trim(), password: fields.password });
        await signIn(response); setFields((value) => ({ ...value, password: "" }));
      }
    });
  }
  async function accept() {
    await run(async () => {
      try { await acceptInvitation(token.current); }
      catch (error) { const current = await invitationStatus(token.current); if (current.status !== "PENDING") { setStatus(current.status); return; } throw error; }
      token.current = "";
      await retryIdentity(); await context?.refreshMemberships(); setSuccess(true);
    });
  }
  return <AuthCard title="Organization invitation" description="Sign in with the invited email and verify it before joining." footer={<>Keep the original invitation email so you can reopen the link if this page is refreshed.</>}>
    <div className="space-y-4">
      {status === "loading" && <p role="status">Checking invitation…</p>}
      {status === "error" && <p role="alert">The invitation could not be checked. Reopen the link to try again.</p>}
      {status !== "loading" && status !== "error" && status !== "PENDING" && <p role="alert">{messages[status]}</p>}
      {message && <p role="status">{message}</p>}
      {success && <><p role="status">Invitation accepted. Choose your organization below.</p><OrganizationSelector /><Link className="underline" href={getLoginRedirect(null, currentUser)}>Continue to dashboard</Link></>}
      {status === "PENDING" && !success && (isLoading ? <p>Checking your session…</p> : isAuthenticated && currentUser ? <>
        <p>Signed in as {currentUser.email}. This must match the invited email.</p>
        <Button disabled={busy} onClick={() => void signOut()}>Use another account</Button>{" "}
        <Button disabled={busy} onClick={() => void run(async () => { const result = await requestVerification(); setMessage(result.verified ? "Your email is verified. You can accept the invitation." : "Verification email sent. Open its link in another tab, then return here to accept."); })}>Request email verification</Button>{" "}
        <Button disabled={busy} onClick={() => void accept()}>Accept invitation</Button>
      </> : <>
        <div className="flex gap-2"><Button disabled={busy} onClick={() => setMode("login")}>Sign in</Button><Button disabled={busy} onClick={() => setMode("register")}>Register</Button></div>
        <form className="space-y-3" onSubmit={submit}>
          {mode === "login" ? <FormField id="email" label="Email" type="email" required value={fields.email} onChange={(e) => setFields({ ...fields, email: e.target.value })} /> : <>
            <p className="text-sm">Use the email address that received the invitation when signing in.</p>
            <FormField id="firstName" label="First name" required maxLength={50} value={fields.firstName} onChange={(e) => setFields({ ...fields, firstName: e.target.value })} />
            <FormField id="lastName" label="Last name" required maxLength={50} value={fields.lastName} onChange={(e) => setFields({ ...fields, lastName: e.target.value })} />
          </>}
          <FormField id="password" label="Password" type="password" required maxLength={100} value={fields.password} onChange={(e) => setFields({ ...fields, password: e.target.value })} />
          <Button type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Continue"}</Button>
        </form>
      </>)}
    </div>
  </AuthCard>;
}

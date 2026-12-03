"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { AuthCard } from "@/components/auth/auth-card";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { login } from "@/lib/api/auth";
import { confirmVerification } from "@/lib/api/invitations";

export default function VerifyEmailPage() {
  const { isLoading, isAuthenticated, currentUser, signIn, signOut } = useAuth();
  const token = useRef("");
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (value) token.current = value;
    window.history.replaceState(null, "", window.location.pathname);
    const reopen = () => {
      if (new URLSearchParams(window.location.hash.slice(1)).has("token")) window.location.reload();
    };
    window.addEventListener("hashchange", reopen);
    return () => window.removeEventListener("hashchange", reopen);
  }, []);
  async function run(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage("");
    try { await work(); } catch { setMessage("The request failed. The verification link may be invalid or expired, or the signed-in account may not match."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void run(async () => { await signIn(await login({ email, password })); setPassword(""); }); }
  return <AuthCard title="Verify email" description="Sign in with the account that requested verification." footer={<>After verification, return to your invitation tab or reopen the invitation email.</>}>
    <div className="space-y-4">
      {message && <p role="alert">{message}</p>}
      {done ? <p role="status">Email verified. Return to your invitation to continue.</p> : isLoading ? <p>Checking your session…</p> : isAuthenticated && currentUser ? <>
        <p>Signed in as {currentUser.email}.</p><Button disabled={busy} onClick={() => void signOut()}>Use another account</Button>{" "}<Button disabled={busy} onClick={() => void run(async () => { await confirmVerification(token.current); token.current = ""; setDone(true); })}>Verify email</Button>
      </> : <form className="space-y-3" onSubmit={submit}>
        <FormField id="email" label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <FormField id="password" label="Password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" disabled={busy}>Sign in</Button>
      </form>}
    </div>
  </AuthCard>;
}

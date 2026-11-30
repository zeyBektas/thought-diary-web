"use client";

import { useEffect, useId, useRef, type FormEvent } from "react";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";

export function MembershipConfirmation({ action, title, impact, status, reason, reasonError, pending, onCancel, onSubmit, onChange }: {
  action: "suspend" | "remove" | "leave" | "promote" | "demote";
  title: string;
  impact: string;
  status?: string;
  reason?: string;
  reasonError?: string;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    heading.current?.focus();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-impact`}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-lg border border-border bg-card p-5 text-foreground shadow-lg backdrop:bg-black/40 sm:p-6"
    onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}>
    <form className="space-y-4" noValidate onSubmit={onSubmit}>
      <h2 ref={heading} tabIndex={-1} id={`${id}-title`} className="wrap-break-word text-lg font-semibold">{title}</h2>
      {status && <p className="text-sm">Current membership status: {status}</p>}
      <p id={`${id}-impact`} className="text-sm text-muted-foreground">{impact}</p>
      {onChange && <>
        <p className="text-sm text-muted-foreground">Do not include email addresses, secrets, or diary details.</p>
        <FormField id={`${id}-reason`} label="Reason" required value={reason} error={reasonError}
          disabled={pending} onChange={(event) => onChange(event.target.value)} />
      </>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>Confirm {action}</Button>
        <Button className="border border-border bg-card text-foreground" disabled={pending} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  </dialog>;
}

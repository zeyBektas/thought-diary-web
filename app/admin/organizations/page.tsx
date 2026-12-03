"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  OrganizationAccessDenied, OrganizationDate, OrganizationStatusLabel, organizationErrorStatus, useOrganizationOperation,
} from "@/components/admin/organization-controls";
import { FormField } from "@/components/auth/form-field";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import { createAdminOrganization, isOrganizationId, listAdminOrganizations, organizationAdminPath } from "@/lib/api/admin-organizations";
import { createOrganizationSchema } from "@/schemas/admin-organization";
import type { AdminOrganization } from "@/types/admin-organizations";

const emptyDraft = { name: "", description: "", website: "", logoUrl: "" };
type Field = keyof typeof emptyDraft;
type Errors = Partial<Record<Field, string>>;

function createError(status: number | undefined) {
  switch (status) {
    case 400: return "The organization was not accepted. Check the form and try again.";
    case 401: return "The request was not retried after session verification. Check the list before submitting again.";
    case 409: return "An organization with this name already exists.";
    default: return "Creation could not be confirmed. Check the organization list before submitting again.";
  }
}

export default function OrganizationsPage() {
  const { busy, denied, run, retryAccess } = useOrganizationOperation();
  const [organizations, setOrganizations] = useState<AdminOrganization[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [created, setCreated] = useState<AdminOrganization | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const createHeading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async (current: () => boolean) => {
    setOrganizations(null);
    setLoadError(null);
    try {
      const result = await listAdminOrganizations();
      if (current()) setOrganizations(result);
    } catch (error) {
      if (!current()) return;
      const status = organizationErrorStatus(error);
      if (status === 403) throw error;
      setLoadError(status === 401 ? "Your session could not be verified." : "Organizations could not be loaded.");
    }
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void run(load));
    return () => window.cancelAnimationFrame(frame);
  }, [load, run]);

  useEffect(() => { if (creating) createHeading.current?.focus(); }, [creating]);

  function change(field: Field, value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || denied) return;
    const parsed = createOrganizationSchema.safeParse({
      name: draft.name,
      description: draft.description || null,
      website: draft.website || null,
      logoUrl: draft.logoUrl || null,
    });
    setFormError(null);
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors;
      setErrors({ name: fields.name?.[0], description: fields.description?.[0], website: fields.website?.[0], logoUrl: fields.logoUrl?.[0] });
      return;
    }
    void run(async (current) => {
      setCreated(null);
      try {
        const result = await createAdminOrganization(parsed.data);
        if (!current()) return;
        if (!isOrganizationId(result.id)) throw new Error("Unexpected organization ID.");
        setCreated(result);
        setCreating(false);
        setDraft(emptyDraft);
        setErrors({});
      } catch (error) {
        if (!current()) return;
        const status = organizationErrorStatus(error);
        if (status === 403) throw error;
        if (status === 409) setErrors({ name: createError(status) });
        else setFormError(createError(status));
        if (status === 401 || status === 409 || status === undefined || status >= 500) await load(current);
        return;
      }
      await load(current);
    });
  }

  return <section className="space-y-5" aria-labelledby="organizations-heading">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <h1 id="organizations-heading" className="text-2xl font-semibold">Organizations</h1>
      {!denied && <div className="flex flex-wrap gap-3">
        <Button className="border border-border !bg-card text-foreground" disabled={busy} onClick={() => void run(load)}>{loadError ? "Retry list" : "Refresh list"}</Button>
        {!creating && <Button disabled={busy || !organizations} onClick={() => setCreating(true)}>Create organization</Button>}
      </div>}
    </header>
    {denied ? <OrganizationAccessDenied busy={busy} retry={() => void retryAccess(load)} /> : <>
      {created && <p role="status" className="wrap-break-word text-sm text-green-700">
        Organization created. <Link className="font-medium underline underline-offset-4" href={organizationAdminPath + "/" + created.id}>View {created.name}</Link>
      </p>}
      {creating && <form className="max-w-2xl space-y-4 border-y border-border py-5" onSubmit={submit} aria-labelledby="create-organization-heading" noValidate>
        <h2 id="create-organization-heading" ref={createHeading} tabIndex={-1} className="text-lg font-semibold">Create organization</h2>
        <p className="text-sm text-muted-foreground">Creating an organization does not create a membership or assign an Organization Admin.</p>
        <FormField id="organization-name" label="Name" required value={draft.name} error={errors.name} disabled={busy} onChange={(event) => change("name", event.target.value)} />
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="organization-description">Description (optional)</label>
          <textarea id="organization-description" rows={4} value={draft.description} disabled={busy}
            aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? "organization-description-error" : undefined}
            className="block w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            onChange={(event) => change("description", event.target.value)} />
          {errors.description && <p id="organization-description-error" role="alert" className="text-sm text-red-700">{errors.description}</p>}
        </div>
        <FormField id="organization-website" type="url" label="Website (optional)" value={draft.website} error={errors.website} disabled={busy} onChange={(event) => change("website", event.target.value)} />
        <FormField id="organization-logo-url" type="url" label="Logo URL (optional)" value={draft.logoUrl} error={errors.logoUrl} disabled={busy} onChange={(event) => change("logoUrl", event.target.value)} />
        {formError && <DiaryError message={formError} />}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>Create</Button>
          <Button className="border border-border bg-card text-foreground" disabled={busy} onClick={() => { setCreating(false); setFormError(null); setErrors({}); }}>Cancel</Button>
        </div>
      </form>}
      {loadError && <DiaryError message={loadError} />}
      {!organizations && !loadError && <p role="status" className="text-sm text-muted-foreground">Loading organizations...</p>}
      {organizations?.length === 0 && <p role="status">No organizations yet.</p>}
      {!!organizations?.length && <ul aria-label="Organizations" className="divide-y divide-border border-y border-border">
        {organizations.map((organization) => <li key={organization.id} className="grid gap-3 px-2 py-4 text-sm sm:grid-cols-[minmax(0,3fr)_1fr_1fr] sm:gap-4">
          <div className="min-w-0 wrap-break-word">
            <Link className="font-semibold underline underline-offset-4" href={organizationAdminPath + "/" + organization.id}>{organization.name}</Link>
            {organization.description && <p className="mt-1 line-clamp-2 whitespace-pre-line text-muted-foreground">{organization.description}</p>}
          </div>
          <div><span className="block text-xs text-muted-foreground">Status</span><OrganizationStatusLabel status={organization.status} /></div>
          <div><span className="block text-xs text-muted-foreground">Created</span><OrganizationDate value={organization.createdAt} /></div>
        </li>)}
      </ul>}
    </>}
  </section>;
}

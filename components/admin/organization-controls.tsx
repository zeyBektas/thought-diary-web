"use client";

import { useCallback, useRef, useState } from "react";
import { useReviewScope } from "@/components/admin/use-review-scope";
import { useAuth } from "@/components/auth/auth-provider";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { isPlatformAdmin } from "@/lib/auth/capabilities";
import type { OrganizationStatus } from "@/types/admin-organizations";

type Scope = () => boolean;
type Task = (current: Scope) => Promise<unknown>;

export function organizationErrorStatus(error: unknown) {
  return error instanceof ApiError ? error.status : undefined;
}

export function useOrganizationOperation() {
  const captureScope = useReviewScope();
  const { retryIdentity } = useAuth();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const run = useCallback(async (task: Task) => {
    const current = captureScope();
    if (!current() || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await task(current);
    } catch (error) {
      if (organizationErrorStatus(error) !== 403) throw error;
      if (current()) setDenied(true);
    } finally {
      inFlight.current = false;
      if (current()) setBusy(false);
    }
  }, [captureScope]);

  const retryAccess = (load: Task) => run(async (current) => {
    if (!isPlatformAdmin(await retryIdentity()) || !current()) return;
    await load(current);
    if (current()) setDenied(false);
  });

  return { busy, denied, run, retryAccess };
}

export function OrganizationAccessDenied({ busy, retry }: { busy: boolean; retry: () => void }) {
  return <div className="space-y-3">
    <DiaryError message="You do not have permission to manage organizations." />
    <Button disabled={busy} onClick={retry}>Retry access check</Button>
  </div>;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function OrganizationDate({ value, showTime = false }: { value: string; showTime?: boolean }) {
  const timestamp = Date.parse(value);
  return <time dateTime={value}>{Number.isNaN(timestamp) ? "Unavailable" : (showTime ? dateTimeFormat : dateFormat).format(timestamp)}</time>;
}

export const organizationStatuses: Record<OrganizationStatus, string> = { ACTIVE: "Active", SUSPENDED: "Suspended" };

export function OrganizationStatusLabel({ status }: { status: OrganizationStatus }) {
  return <span className={status === "ACTIVE" ? "font-medium text-green-700" : "font-medium text-amber-800"}>{organizationStatuses[status]}</span>;
}

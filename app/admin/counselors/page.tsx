"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useReviewScope } from "@/components/admin/use-review-scope";
import { DiaryError } from "@/components/diary/diary-loading";
import { Button } from "@/components/ui/button";
import {
  accountStatus, applicantName, formatReviewDate, profileStatuses, reviewFilter,
  reviewFilters, reviewPath, reviewQuery, type ReviewFilter,
} from "@/lib/admin/counselor-review";
import { listCounselorReviews } from "@/lib/api/admin-counselors";
import { ApiError } from "@/lib/api/client";
import type { AdminCounselorProfile } from "@/types/api";

const pageSize = 20;

function ReviewRows({ profiles, filter }: { profiles: AdminCounselorProfile[]; filter: ReviewFilter }) {
  const [page, setPage] = useState(1);
  const matching = profiles.filter((profile) => filter === "ALL" || profile.approvalStatus === filter);
  const pageCount = Math.ceil(matching.length / pageSize);
  const currentPage = Math.min(page, pageCount);
  if (!profiles.length) return <p role="status">No counselor applications yet.</p>;
  if (!matching.length) return <p role="status">No applications match this status.</p>;

  return (
    <>
      <ul aria-label="Counselor applications" className="divide-y divide-border border-y border-border">
        {matching.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((profile) => (
          <li key={profile.id} className="grid min-w-0 gap-3 px-2 py-4 text-sm sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr] sm:items-center sm:gap-4">
            <div className="min-w-0 wrap-break-word">
              <Link className="font-semibold underline underline-offset-4" href={reviewPath + "/" + profile.id + reviewQuery(filter)}>
                {applicantName(profile)}
              </Link>
              {profile.user.username && <p className="text-muted-foreground">@{profile.user.username}</p>}
            </div>
            <div><span className="block text-xs text-muted-foreground">Application</span>{profileStatuses[profile.approvalStatus]}</div>
            <div><span className="block text-xs text-muted-foreground">Account</span>{accountStatus(profile)}</div>
            <div><span className="block text-xs text-muted-foreground">Submitted</span><time dateTime={profile.createdAt}>{formatReviewDate(profile.createdAt)}</time></div>
          </li>
        ))}
      </ul>
      {pageCount > 1 && (
        <nav aria-label="Review pages" className="flex flex-wrap items-center gap-3">
          <Button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</Button>
          <span role="status" className="text-sm">Page {currentPage} of {pageCount}</span>
          <Button disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</Button>
        </nav>
      )}
    </>
  );
}

export default function CounselorReviewPage() {
  const router = useRouter();
  const filter = reviewFilter(useSearchParams().get("status"));
  const captureScope = useReviewScope();
  const [profiles, setProfiles] = useState<AdminCounselorProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);

  const load = useCallback(async () => {
    const isCurrent = captureScope();
    if (pending.current || !isCurrent()) return;
    pending.current = true;
    setError(null);
    setProfiles(null);
    try {
      const result = await listCounselorReviews();
      if (isCurrent()) setProfiles(result);
    } catch (error) {
      if (isCurrent()) {
        setError(error instanceof ApiError && error.status === 403
          ? "You do not have permission to view counselor applications."
          : "Counselor applications could not be loaded.");
      }
    } finally {
      pending.current = false;
    }
  }, [captureScope]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => void load());
    return () => window.cancelAnimationFrame(frame);
  }, [load]);

  return (
    <section className="space-y-5" aria-labelledby="review-title">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 id="review-title" className="text-2xl font-semibold">Counselor review</h1>
        <Button disabled={!profiles && !error} onClick={() => void load()}>{error ? "Retry list" : "Refresh list"}</Button>
      </header>
      {profiles !== null && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="review-status" className="font-medium">Application status</label>
          <select
            id="review-status" value={filter}
            onChange={(event) => router.replace(reviewPath + reviewQuery(reviewFilter(event.target.value)), { scroll: false })}
            className="rounded-lg border border-border bg-background px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {reviewFilters.map((status) => <option key={status} value={status}>{status === "ALL" ? "All" : profileStatuses[status]}</option>)}
          </select>
        </div>
      )}
      {!profiles && !error && <p role="status" className="text-sm text-muted-foreground">Loading counselor applications...</p>}
      {error && <DiaryError message={error} />}
      {profiles && <ReviewRows key={filter} profiles={profiles} filter={filter} />}
    </section>
  );
}

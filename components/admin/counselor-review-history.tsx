import { formatReviewDate, isProfileStatus, profileStatuses } from "@/lib/admin/counselor-review";
import type { CounselorReviewEvent, JsonValue } from "@/types/api";

const actionLabels = new Map([
  ["COUNSELOR_APPLICATION_SUBMITTED", "Application submitted"],
  ["COUNSELOR_PROFILE_UPDATED", "Profile updated"],
  ["COUNSELOR_APPLICATION_RESUBMITTED", "Application resubmitted"],
  ["COUNSELOR_APPROVED", "Profile approved"],
  ["COUNSELOR_REJECTED", "Application rejected"],
  ["COUNSELOR_SUSPENDED", "Profile suspended"],
  ["COUNSELOR_REINSTATED", "Profile reinstated"],
]);

function eventMetadata(value: JsonValue) {
  const data = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const { from, to, reason, revokedGrantCount } = data;
  return {
    from: isProfileStatus(from) ? profileStatuses[from] : null,
    to: isProfileStatus(to) ? profileStatuses[to] : null,
    reason: typeof reason === "string" && reason.trim() ? reason : null,
    count: typeof revokedGrantCount === "number" && Number.isSafeInteger(revokedGrantCount) && revokedGrantCount >= 0
      ? revokedGrantCount : null,
  };
}

export function CounselorReviewHistory({ events }: { events: CounselorReviewEvent[] }) {
  if (!events.length) return <p className="text-sm text-muted-foreground">No review history yet.</p>;
  return (
    <ol className="space-y-4 border-l border-border pl-4">
      {events.map((event) => {
        const metadata = eventMetadata(event.metadata);
        return (
          <li key={event.id} className="space-y-1 wrap-break-word">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <h3 className="text-sm font-semibold">{actionLabels.get(event.action) ?? "Other review event"}</h3>
              <time dateTime={event.createdAt} className="text-xs text-muted-foreground">{formatReviewDate(event.createdAt, true)}</time>
            </div>
            <dl className="space-y-1 text-sm">
              <div><dt className="inline font-medium">Actor user ID: </dt><dd className="inline">{event.actorUserId}</dd></div>
              <div><dt className="inline font-medium">Result: </dt><dd className="inline">{event.result}</dd></div>
              {(metadata.from || metadata.to) && (
                <div>
                  <dt className="inline font-medium">Status: </dt>
                  <dd className="inline">{metadata.from && metadata.to ? metadata.from + " to " + metadata.to : metadata.to ?? metadata.from}</dd>
                </div>
              )}
              {metadata.reason !== null && <div><dt className="font-medium">Reason</dt><dd className="whitespace-pre-wrap">{metadata.reason}</dd></div>}
              {metadata.count !== null && <div><dt className="inline font-medium">Grants revoked: </dt><dd className="inline">{metadata.count}</dd></div>}
            </dl>
          </li>
        );
      })}
    </ol>
  );
}

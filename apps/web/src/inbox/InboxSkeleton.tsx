import { Skeleton } from "@apx/ui";

const ROWS = 5;

/** Rows sketched while the list loads, never an empty list. */
export function InboxSkeleton() {
  return (
    <div className="inbox__skeleton" role="status" aria-busy="true">
      {Array.from({ length: ROWS }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with nothing else to tell them apart
        <div key={i} className="inbox__skelrow">
          <Skeleton shape="circle" width={36} />
          <div className="inbox__skeltext">
            <Skeleton width={`${60 - (i % 3) * 10}%`} />
            <Skeleton width={`${85 - (i % 2) * 20}%`} />
          </div>
        </div>
      ))}
    </div>
  );
}

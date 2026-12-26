import "./list-pending.css";
import { Button, EmptyState, Icons, Skeleton } from "@apx/ui";
import { useT } from "../i18n/index.ts";

/** A list still on its way, or one that did not arrive and can be asked for again: never an empty box. */
export function ListPending({ failed, onRetry }: { failed: boolean; onRetry(): void }) {
  const t = useT();
  if (failed)
    return (
      <EmptyState
        icon={<Icons.TriangleAlert />}
        title={t("list.failed")}
        action={
          <Button size="sm" variant="secondary" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        }
      />
    );
  return (
    <div className="listpending" role="status" aria-label={t("list.loading")}>
      {["60%", "45%", "70%", "50%"].map((width) => (
        <div key={width}>
          <Skeleton shape="circle" width={28} />
          <span>
            <Skeleton width={width} />
            <Skeleton width="30%" height={9} />
          </span>
        </div>
      ))}
    </div>
  );
}

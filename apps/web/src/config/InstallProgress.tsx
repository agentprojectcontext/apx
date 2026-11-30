export function InstallProgress({ label, received, total }: { label: string; received: number; total: number }) {
  const percent = downloadPercent(received, total);
  return (
    <div className="localstt__progress">
      <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        {percent !== undefined && <span style={{ width: `${percent}%` }} />}
      </div>
      <small aria-hidden="true">{label}</small>
    </div>
  );
}

export function downloadPercent(received: number, total: number): number | undefined {
  return total > 0 ? Math.min(100, Math.max(0, Math.floor((received / total) * 100))) : undefined;
}

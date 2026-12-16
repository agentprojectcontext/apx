// Only fixed stage names and validated counters may leave the log. Never copy a raw line.
const stages = new Set([
  "started",
  "transcribing",
  "transcript ignored",
  "transcript received",
  "model requested",
  "first model text",
  "model completed",
  "model cancelled",
  "model timeout",
  "model failed: no model",
  "model failed: provider error",
  "model failed: empty reply",
  "wait phrase",
  "speech requested",
  "first audio sent",
  "speech without audio",
  "interrupted",
  "turn ended",
  "ended",
]);

export function callReport(lines: readonly { msg: string; detail?: string | undefined }[]): string {
  const rows: string[] = [];
  let latest: string | undefined;
  for (const line of [...lines].reverse()) {
    if (!line.msg.startsWith("call ") || !stages.has(line.msg.slice(5)) || !line.detail) continue;
    try {
      const data = JSON.parse(line.detail);
      if (typeof data?.call !== "string" || !data.call) continue;
      latest ??= data.call;
      if (data.call !== latest) continue;
      if (line.msg === "call started") {
        rows.push("0ms started");
        break;
      }
      const { elapsedMs, turn } = data;
      if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0) continue;
      const label = Number.isSafeInteger(turn) && turn >= 0 ? ` #${turn}` : "";
      rows.push(`${elapsedMs}ms${label} ${line.msg.slice(5)}`);
    } catch {
      // The log tail can contain a truncated detail.
    }
  }
  return rows.length ? ["APX call", ...rows.reverse()].join("\n") : "";
}

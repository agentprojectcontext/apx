// Lets one repeated condition (a service down, a connection dropping again) reach the log once per window, with how
// many identical lines were held back, so a failure loop never fills the log file.

/** Returns, for a key, whether to log now and how many calls with that key were held back since the last line. */
export function createLogGate(everyMs = 60_000, now: () => number = Date.now) {
  const seen = new Map<string, { at: number; held: number }>();
  return (key: string): { log: boolean; held: number } => {
    const t = now();
    const s = seen.get(key);
    if (s && t >= s.at && t - s.at < everyMs) {
      s.held++;
      return { log: false, held: 0 };
    }
    seen.set(key, { at: t, held: 0 });
    if (seen.size > 200) for (const [k, v] of seen) if (t - v.at >= everyMs) seen.delete(k);
    return { log: true, held: s?.held ?? 0 };
  };
}

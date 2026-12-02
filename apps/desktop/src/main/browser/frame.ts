/** Discard a preview if its native view was replaced while Chromium was capturing. */
export async function currentFrame<T>(
  current: () => T | undefined | false,
  capture: () => Promise<string | null>,
): Promise<string | null> {
  const view = current();
  if (!view) return null;
  try {
    const frame = await capture();
    return current() === view ? frame : null;
  } catch {
    return null;
  }
}

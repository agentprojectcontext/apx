/** A function whose module loads at its first call: what few installs use stays out of an idle core's memory. */
export function defer<F extends (...args: never[]) => unknown>(load: () => F): F {
  let fn: F | undefined;
  return ((...args: never[]) => {
    fn ??= load();
    return fn(...args);
  }) as F;
}

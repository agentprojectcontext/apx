// A slow list or transcript must not hold the socket retry loop hostage.
export async function refreshWhileLive(
  closed: Promise<unknown>,
  bootstrap: () => Promise<void>,
  history: () => Promise<void>,
): Promise<boolean> {
  const lost = closed.then(() => false);
  if (!(await Promise.race([lost, bootstrap().then(() => true)]))) return false;
  return Promise.race([lost, history().then(() => true)]);
}

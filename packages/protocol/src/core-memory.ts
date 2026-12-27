// How glibc keeps memory for the core on Linux: two pools for all its threads and what is freed given back, instead of
// a pool per thread that stays at whatever size the start left it. Other systems ignore these variables.
// See HISTORY.md#linux-memory-pools

/** Whoever starts the core sets these: glibc reads them once, as the process begins. */
export const CORE_MEMORY_ENV: Readonly<Record<string, string>> = {
  MALLOC_ARENA_MAX: "2",
  MALLOC_TRIM_THRESHOLD_: "131072",
};

/** Already read by then: taken out so the programs agents run keep the system's own way. The owner's values stay. */
export function dropCoreMemoryEnv(env: NodeJS.ProcessEnv): void {
  for (const [key, value] of Object.entries(CORE_MEMORY_ENV)) if (env[key] === value) delete env[key];
}

import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { RunTimers } from "../engine/engine.ts";
import type { FileBinding } from "./file-binding.ts";
import type { FilePolicy, MetadataRequest, MetadataResult } from "./file-metadata.ts";

const MAX_READERS = 4;
const DEADLINE_MS = 8_000;
let readers = 0;

export type FileReadRequest = {
  file: string;
  maxBytes: number;
  base?: string;
  document?: boolean;
  followLinks?: boolean;
  binding?: FileBinding | undefined;
};
export type ReaderRequest = { read: FileReadRequest } | { metadata: MetadataRequest };
type Reply = { result: Buffer | MetadataResult } | { error: string };

export type FileReaderOptions = {
  start?: () => ChildProcess;
  timers?: Pick<RunTimers, "after">;
};

/** A slot remains occupied until the OS actually reaps the child, even after the caller times out. */
export async function withFileReader<T>(
  use: (reader: FileReader) => Promise<T>,
  signal?: AbortSignal,
  options: FileReaderOptions = {},
): Promise<T> {
  signal?.throwIfAborted();
  if (readers >= MAX_READERS) throw new Error("file readers busy; try again later");
  readers++;
  let child: ChildProcess;
  try {
    child = options.start
      ? options.start()
      : spawn(process.execPath, [fileURLToPath(new URL("./file-reader-child.ts", import.meta.url))], {
          stdio: ["ignore", "ignore", "ignore", "ipc"],
          serialization: "advanced",
          windowsHide: true,
        });
  } catch (err) {
    readers--;
    throw err;
  }
  const timers = options.timers ?? {
    after(ms: number, callback: () => void) {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
  };
  let failure: Error | undefined;
  let terminating = false;
  let pending: { resolve(value: Buffer | MetadataResult): void; reject(err: unknown): void } | undefined;
  const stop = (err: Error) => {
    failure ??= err;
    pending?.reject(failure);
    pending = undefined;
    if (!terminating) {
      terminating = true;
      child.kill("SIGKILL");
    }
  };
  const abort = () => stop(new Error("file read cancelled"));
  const cancelTimer = timers.after(DEADLINE_MS, () => stop(new Error("file read timed out")));
  signal?.addEventListener("abort", abort, { once: true });
  child.on("message", (reply: Reply) => {
    const waiting = pending;
    pending = undefined;
    if ("error" in reply) waiting?.reject(new Error(reply.error));
    else waiting?.resolve(reply.result);
  });
  child.once("error", (err) => stop(err));
  child.once("close", () => {
    readers--;
    cancelTimer();
    signal?.removeEventListener("abort", abort);
    stop(new Error("file reader stopped"));
  });
  const call = (request: ReaderRequest): Promise<Buffer | MetadataResult> => {
    if (failure) return Promise.reject(failure);
    if (pending) return Promise.reject(new Error("concurrent file reader request"));
    if ("metadata" in request && Buffer.byteLength(JSON.stringify(request)) > 1024 * 1024)
      return Promise.reject(new Error("folder policy is over the file-reader limit"));
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      child.send(request, (err) => {
        if (err) stop(err);
      });
    });
  };
  const reader: FileReader = {
    read: async (request) => (await call({ read: request })) as Buffer,
    metadata: async (request) => (await call({ metadata: request })) as MetadataResult,
    async policy<T>(policy: FilePolicy<T>): Promise<T> {
      let step = policy.next();
      while (!step.done) {
        let result: MetadataResult;
        try {
          result = await reader.metadata(step.value);
        } catch (err) {
          step = policy.throw(err);
          continue;
        }
        step = policy.next(result);
      }
      return step.value;
    },
  };
  try {
    if (signal?.aborted) abort();
    return await use(reader);
  } finally {
    cancelTimer();
    signal?.removeEventListener("abort", abort);
    stop(new Error("file reader closed"));
  }
}

export type FileReader = {
  read(request: FileReadRequest): Promise<Buffer>;
  metadata(request: MetadataRequest): Promise<MetadataResult>;
  policy<T>(policy: FilePolicy<T>): Promise<T>;
};

export const readFileIsolated = (request: FileReadRequest, signal?: AbortSignal) =>
  withFileReader((reader) => reader.read(request), signal);

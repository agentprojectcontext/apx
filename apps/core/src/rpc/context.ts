import type { Actor, ClientRole, ClientScope } from "@apx/protocol";
import type { OwnerAsked } from "../domain/separate-work.ts";
import type { Log } from "../log.ts";

/** Who is calling. Every handler gets it explicitly — no ambient/implicit identity. */
export type CallContext = {
  mediaJson?: (data: Buffer, mime: string) => void;
  mediaChunk?: (data: Buffer, offset: number, total: number, mime: string) => void;
  transport: "http" | "ws" | "internal";
  role: ClientRole;
  /** A human operator, or a model-driven client; methods marked `access: "human"` refuse the latter. */
  actor: Actor;
  session: string | undefined;
  log: Log;
  /** Set by the transport for direct loopback requests, never by a caller's payload. */
  local?: boolean;
  /** Set when an outside app calls with its client token: it acts as a model, only within its scopes. */
  client?: { id: string; name: string; scopes: ClientScope[] } | undefined;
  /** Set when one of the owner's paired devices calls with its own key. */
  device?: { id: string; name: string } | undefined;
  /** Set when an agent's tool calls a method in-process: which agent, in which run, thread and tool call. */
  agent?: { id: string; run_id: string; thread_id: string; call_id?: string | undefined } | undefined;
  /** Core-only proof that continue_session made this call, with its observation boundary. */
  sessionFollowup?: { outside: boolean; reply?: boolean } | undefined;
  /** Core-only: whether the owner asked for the tool call behind this one (engine/owner-meant.ts). */
  asked?: OwnerAsked | undefined;
  /** Core-only: the base project's agent that puts on the hat this call gives a task (rpc/offers.ts). */
  wearer?: string | undefined;
  /**
   * Internal Flow admission: the event (or, with `graph`, one step of its pinned revision) and its run commit
   * together. Never accepted from a transport.
   */
  flowEvent?: { flow: string; event: string; graph?: { revision: number; node: string } };
  /** Core-only receipt linking admission and deduplication in one transaction. */
  extensionEvent?: { extension: string; generation: string; receipt: string };
  /** Core-only certificates bound to reviewed memory text and sources; never decoded from request params. */
  memoryReviewed?: readonly string[] | undefined;
  /** Set by the channel manager only (never from a request): who wrote on which channel conversation. */
  channel?:
    | {
        id: string;
        conversation: string;
        message?: string | undefined;
        source_message?: string | undefined;
        person_id: string;
        name: string;
        role: "owner" | "contact";
        /** Only channel ingestion supplies attachment-note provenance, never an RPC caller. */
        attachmentNotes?: string[] | undefined;
      }
    | undefined;
};

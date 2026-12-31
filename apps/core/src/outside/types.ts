// A program of the owner's that keeps sessions of its own on this computer (Claude Code, Codex, any ACP agent). Each
// says how to list them, read them and reach one it has open; nothing else in APX knows which program it is.
import type { NativeTurn } from "../import/native-sessions.ts";

export type OutsideSession = {
  id: string;
  title: string;
  /** The folder it works in: it goes on there. */
  cwd: string;
  updated_at: string;
  /** The app it was last used in, as the owner calls it ("Claude Desktop"), when the program says. */
  app?: string | undefined;
};

/** A turn of a session, dated when the program keeps the time. */
export type OutsideTurn = NativeTurn;

/** What an open session did with a message: nothing yet, took it, or answered it. */
export type Heard =
  | { state: "waiting"; moved: number }
  | { state: "taken"; moved: number }
  | { state: "answered"; text: string }
  | { state: "stopped" };

/** A session some program has open right now: a second process on it would step on its work. */
export type OpenSession = {
  app: string;
  /** Hands it a message signed by `from`, in its own conversation. */
  send(text: string, from: string, signal: AbortSignal): Promise<void>;
  /** What became of the last message sent. */
  heard(): Heard;
};

export type OutsideProgram = {
  /** What people call the apps that share these sessions. */
  names: string[];
  list(limit: number): Promise<OutsideSession[]>;
  /** What was said in it, oldest first, text only. */
  turns(session: OutsideSession, max: number): Promise<OutsideTurn[]>;
  /** When its conversation last changed, for a program that can say it without reading it. */
  touched?(id: string): number | undefined;
  /** The program that has it open now, if one does and this program can tell. */
  open?(id: string): Promise<OpenSession | undefined>;
};

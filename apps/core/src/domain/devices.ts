// The owner's paired devices. A device's token is random; only its sha256 is stored.
import { createHash, randomBytes } from "node:crypto";
import type { Device, DevicePlatform, PushTarget } from "@apx/protocol";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

type Row = {
  id: string;
  name: string;
  platform: string;
  created_at: string;
  last_seen_at: string | null;
  push: string | null;
};
const pushOf = (r: Row): PushTarget | undefined => {
  try {
    return r.push ? (JSON.parse(r.push) as PushTarget) : undefined;
  } catch {
    return undefined;
  }
};
const toDevice = (r: Row): Device => {
  const push = pushOf(r)?.kind;
  return {
    id: r.id,
    name: r.name,
    platform: r.platform as DevicePlatform,
    created_at: r.created_at,
    ...opt("last_seen_at", r.last_seen_at),
    ...(push ? { push } : {}),
  };
};

/** Pending pairing codes (by hash, with when each runs out) and the wrong-code count: kept so a restart voids neither. */
export type PairingState = { codes: Record<string, number>; misses: number; locked_until: number };
const PAIRING_KEY = "devices:pairing";
const noPairing = (): PairingState => ({ codes: {}, misses: 0, locked_until: 0 });

export function devicesRepo({ one, all, run }: Sql) {
  function register(name: string, platform: DevicePlatform, tokenHash: string): Device {
    const id = newId("dev");
    run(qb.insertInto("devices").values({ id, name, platform, token_hash: tokenHash, created_at: now() }));
    const r = one(qb.selectFrom("devices").selectAll().where("id", "=", id));
    if (!r) throw new Error("device not stored");
    return toDevice(r);
  }
  return {
    codeHash: hashOf,
    pairing(): PairingState {
      const raw = one(qb.selectFrom("meta").select("value").where("key", "=", PAIRING_KEY))?.value;
      try {
        const v = raw ? (JSON.parse(raw) as Partial<PairingState>) : {};
        return { ...noPairing(), ...v };
      } catch {
        return noPairing();
      }
    },
    savePairing(state: PairingState): void {
      const value = JSON.stringify(state);
      run(
        qb
          .insertInto("meta")
          .values({ key: PAIRING_KEY, value })
          .onConflict((c) => c.column("key").doUpdateSet({ value })),
      );
    },
    list(): Device[] {
      return all(qb.selectFrom("devices").selectAll().where("revoked_at", "is", null).orderBy("created_at")).map(
        toDevice,
      );
    },
    create(name: string, platform: DevicePlatform): { device: Device; token: string } {
      const token = `apxd_${randomBytes(32).toString("base64url")}`;
      return { device: register(name, platform, hashOf(token)), token };
    },
    registerAndroid(name: string, tokenHash: string): Device | undefined {
      // Never resurrect a revoked key or alias an existing phone.
      if (
        !/^[0-9a-f]{64}$/.test(tokenHash) ||
        one(qb.selectFrom("devices").select("id").where("token_hash", "=", tokenHash))
      )
        return;
      return register(name, "android", tokenHash);
    },
    /** The live device a token belongs to (its use noted at most once a minute); undefined when unknown or revoked. */
    byToken(token: string): Device | undefined {
      if (!token.startsWith("apxd_")) return undefined;
      const r = one(
        qb.selectFrom("devices").selectAll().where("token_hash", "=", hashOf(token)).where("revoked_at", "is", null),
      );
      if (!r) return undefined;
      if (!r.last_seen_at || Date.now() - Date.parse(r.last_seen_at) > 60_000)
        run(qb.updateTable("devices").set({ last_seen_at: now() }).where("id", "=", r.id));
      return toDevice(r);
    },
    get(id: string): Device | undefined {
      const r = one(qb.selectFrom("devices").selectAll().where("id", "=", id).where("revoked_at", "is", null));
      return r ? toDevice(r) : undefined;
    },
    setPush(id: string, push: PushTarget | null): Device | undefined {
      run(
        qb
          .updateTable("devices")
          .set({ push: push ? JSON.stringify(push) : null })
          .where("id", "=", id),
      );
      return this.get(id);
    },
    /** Where a live device takes push notices. */
    pushTarget(id: string): PushTarget | undefined {
      const r = one(qb.selectFrom("devices").selectAll().where("id", "=", id).where("revoked_at", "is", null));
      return r ? pushOf(r) : undefined;
    },
    revoke(id: string): boolean {
      return (
        run(qb.updateTable("devices").set({ revoked_at: now() }).where("id", "=", id).where("revoked_at", "is", null)) >
        0
      );
    },
  };
}

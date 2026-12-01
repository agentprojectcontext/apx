import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { samePath } from "../../../core/src/paths.ts";
import { tempDir } from "../../../core/src/testkit/platform.ts";
import { shimIdentity } from "./app-shim-policy.ts";
import { authenticateShimStart, shimArguments, shimStartVerifier } from "./app-shim-start.ts";

test("startup never authenticates against an incompatible or prototype host", () => {
  const prepare = () => true;
  assert.equal(shimStartVerifier({}), undefined);
  assert.equal(shimStartVerifier({ getVerifiedAppShimABI: () => 0, prepareVerifiedAppShim: prepare }), undefined);
  assert.equal(shimStartVerifier({ getVerifiedAppShimABI: () => 2, prepareVerifiedAppShim: prepare }), prepare);
});

test("untrusted startup flags cannot select a profile or suppress its panel", async () => {
  await using dir = tempDir("apx-shim-start-");
  const keys = path.join(dir.path, "app-shim-keys");
  fs.mkdirSync(keys);
  const file = path.join(keys, `srf_notes-${"a".repeat(32)}`);
  fs.writeFileSync(path.join(dir.path, "app-icons.json"), JSON.stringify({ icons: { srf_notes: { shimKey: file } } }));
  const args = [
    `--app-shim-id=${shimIdentity("srf_notes")}`,
    "--app-shim-channel=endpoint",
    "--app-shim-proof=attestation",
  ];
  assert.deepEqual(shimArguments(args), { id: shimIdentity("srf_notes"), channel: "endpoint", proof: "attestation" });
  let calls = 0;
  const reject = () => {
    calls++;
    return false;
  };
  assert.equal(authenticateShimStart(args.slice(0, 1), dir.path, reject), false);
  assert.equal(calls, 0);
  assert.equal(authenticateShimStart(args, dir.path, reject), false);
  assert.equal(calls, 1);
  assert.equal(authenticateShimStart(args, dir.path), false);
  assert.equal(
    authenticateShimStart(
      args,
      dir.path,
      (channel, id, key, proof) =>
        channel === "endpoint" && id === shimIdentity("srf_notes") && samePath(key, file) && proof === "attestation",
    ),
    true,
  );
  fs.writeFileSync(
    path.join(dir.path, "app-icons.json"),
    JSON.stringify({ icons: { srf_notes: { shimKey: path.join(dir.path, "outside") } } }),
  );
  assert.equal(
    authenticateShimStart(args, dir.path, () => {
      throw new Error("Must not authenticate an outside key");
    }),
    false,
  );
});

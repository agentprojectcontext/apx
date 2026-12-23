import assert from "node:assert/strict";
import { test } from "node:test";
import { core, oauthServer, signIn } from "./oauth-server.test-support.ts";

for (const page of [
  "file:///Applications/Acme.app",
  "smb://files.acme.example/share",
  "acme-app://run?x=1",
  "http://auth.acme.example/authorize",
])
  test(`a sign-in page at ${page.split(":")[0]}: that is not https is never handed over to be opened`, async () => {
    const env = await core();
    const remote = await oauthServer({ announce: { authorization_endpoint: page } });
    try {
      await env.client.call("mcp.set", { name: "northwind", server: { url: `${remote.base}/mcp` } });
      const s = await signIn(env);
      assert.equal(s.sign_in_url, undefined);
      assert.equal(s.status, "error");
      assert.match(s.error ?? "", /not at an https address/);
    } finally {
      await env.core.close();
      await env.cleanup();
      await remote.close();
    }
  });

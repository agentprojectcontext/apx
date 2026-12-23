import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { phoneLink } = createRequire(import.meta.url)("../plugins/phone-link.js") as {
  phoneLink: (env: Record<string, string | undefined>) => unknown;
};
const webClientId = "1-acme.apps.googleusercontent.com";
const account = JSON.stringify({ project: "acme-account", apiKey: "public-application-key" });

test("a build that names no web client never offers Google, whatever else it carries", () => {
  for (const unset of [undefined, "", "  "])
    assert.equal(phoneLink({ APX_ACCOUNT_CLIENT: account, APX_PHONE_GOOGLE_WEB_CLIENT_ID: unset }), undefined);
});

test("the web client is enough: the project and key are the account's", () => {
  assert.deepEqual(phoneLink({ APX_ACCOUNT_CLIENT: account, APX_PHONE_GOOGLE_WEB_CLIENT_ID: ` ${webClientId} ` }), {
    project: "acme-account",
    apiKey: "public-application-key",
    webClientId,
  });
  assert.deepEqual(
    phoneLink({
      APX_ACCOUNT_CLIENT: account,
      APX_PHONE_GOOGLE_WEB_CLIENT_ID: webClientId,
      APX_PHONE_FIREBASE_PROJECT: "northwind-test",
      APX_PHONE_FIREBASE_API_KEY: "another-public-key",
    }),
    { project: "northwind-test", apiKey: "another-public-key", webClientId },
  );
});

test("a build that asks for Google and cannot have it stops, without showing what it was given", () => {
  for (const env of [
    {},
    { APX_ACCOUNT_CLIENT: "" },
    { APX_ACCOUNT_CLIENT: "{private" },
    { APX_ACCOUNT_CLIENT: "null" },
    { APX_ACCOUNT_CLIENT: JSON.stringify({ project: "../private", apiKey: "k" }) },
    { APX_ACCOUNT_CLIENT: JSON.stringify({ project: "acme-account", apiKey: " " }) },
    { APX_ACCOUNT_CLIENT: account, APX_PHONE_GOOGLE_WEB_CLIENT_ID: "private secret" },
  ])
    assert.throws(
      () => phoneLink({ APX_PHONE_GOOGLE_WEB_CLIENT_ID: webClientId, ...env }),
      (error: Error) => /APX_/.test(error.message) && !/private/.test(error.message),
    );
});

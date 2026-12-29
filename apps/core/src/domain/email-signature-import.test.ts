import assert from "node:assert/strict";
import { test } from "node:test";
import { safeSignatureHtml } from "@apx/protocol";
import { importedSignature } from "./email-signature-import.ts";

test("Gmail's rich signature keeps its links, image and lines in APX's subset, with its text beside", () => {
  const gmail = `<div dir="ltr"><div style="color:rgb(34,34,34)"><font face="arial" size="2"><b>Alex Rivera</b></font><br>CTO &middot; Acme</div><table cellpadding="0"><tr><td><a href="https://www.example.com" target="_blank" style="color:blue">www.example.com</a></td></tr><tr><td><img src="https://example.com/logo.png" width="96" height="32" alt="Acme" style="display:block"></td></tr></table><div><span>+1&nbsp;555&nbsp;0100</span></div><style>p{color:red}</style><script>alert(1)</script></div>`;
  const got = importedSignature(gmail);
  assert.equal(got.text, "Alex Rivera\nCTO · Acme\nwww.example.com\n+1 555 0100");
  assert.ok(got.html && safeSignatureHtml(got.html), got.html);
  assert.match(got.html ?? "", /<div style="color:rgb\(34,34,34\)">/);
  assert.ok(
    got.html?.includes(
      '<table cellpadding="0"><tr><td><a href="https://www.example.com" style="color:blue">www.example.com</a></td></tr>',
    ),
  );
  assert.ok(
    got.html?.includes(
      '<img src="https://example.com/logo.png" width="96" height="32" alt="Acme" style="display:block">',
    ),
  );
  assert.doesNotMatch(got.html ?? "", /<style|target|<font|script|alert|color:red/);
});

test("nested tables retain layout and nonbreaking spaces without active attributes or CSS", () => {
  const got = importedSignature(
    `<table role='presentation'><tr><td colspan='2' onclick='bad()' style='padding:6px 0 0;background:url(https://example.com);position:fixed;color:#123'><table><tr><td>One&nbsp;&nbsp;Two</td></tr></table></td></tr></table>`,
  );
  assert.equal(got.text, "One Two");
  assert.equal(
    got.html,
    '<table role="presentation"><tr><td colspan="2" style="padding:6px 0 0;color:#123"><table><tr><td>One&nbsp;&nbsp;Two</td></tr></table></td></tr></table>',
  );
});

test("an image sized by style keeps its pixel size", () => {
  const got = importedSignature(
    `<img src="https://example.com/me.jpg" style="width: 96px; height:96.5px;border-radius:50%">`,
  );
  assert.equal(got.html, '<img src="https://example.com/me.jpg" width="96" height="96">');
});

test("links APX cannot keep lose their address, not their words; a plain signature stays text only", () => {
  const got = importedSignature(`<a href="http://insecure.example.com">Site</a> <a href="javascript:alert(1)">x</a>`);
  assert.ok(got.html && safeSignatureHtml(got.html));
  assert.doesNotMatch(got.html ?? "", /href/);
  assert.equal(got.text, "Site x");
  assert.deepEqual(importedSignature("Alex Rivera · Acme"), { text: "Alex Rivera · Acme" });
  assert.deepEqual(importedSignature(""), { text: "" });
});

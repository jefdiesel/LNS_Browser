import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { sameOriginRequest, shellCsp } from "../src/shell-security.js";

test("the shell's CSP allows exactly its own inline script and keeps the site frame on this server", () => {
  const html = readFileSync(new URL("../src/ui/index.html", import.meta.url));
  const csp = shellCsp(html);
  const script = html.toString("utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
  const hash = createHash("sha256").update(script, "utf8").digest("base64");
  assert.match(csp, new RegExp(`script-src 'sha256-${hash.replace(/[+/=]/g, "\\$&")}'(;|$)`));
  assert.doesNotMatch(csp, /unsafe-inline'[^;]*;?\s*$|script-src[^;]*unsafe/);
  assert.match(csp, /frame-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test("the shell lists a manifest's file names as text, never as markup", () => {
  const html = readFileSync(new URL("../src/ui/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /innerHTML\s*=\s*`/);
});

test("a change to config or publish comes only from this browser's own page", () => {
  const req = (headers) => ({ headers });
  assert.equal(sameOriginRequest(req({ origin: "http://127.0.0.1:7777", "sec-fetch-site": "same-origin" }), 7777), true);
  assert.equal(sameOriginRequest(req({ origin: "http://localhost:7777" }), 7777), true);
  assert.equal(sameOriginRequest(req({}), 7777), true); // curl and other tools send no Origin
  assert.equal(sameOriginRequest(req({ origin: "https://evil.example" }), 7777), false);
  assert.equal(sameOriginRequest(req({ origin: "null" }), 7777), false); // a sandboxed site frame
  assert.equal(sameOriginRequest(req({ "sec-fetch-site": "cross-site" }), 7777), false);
  assert.equal(sameOriginRequest(req({ origin: "http://127.0.0.1:7778" }), 7777), false);
});

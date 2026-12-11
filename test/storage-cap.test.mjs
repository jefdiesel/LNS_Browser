// A download over the size limit is refused while it is read, not after all of it arrived.
import test from "node:test";
import assert from "node:assert/strict";
import { StorageClient } from "../src/storage.js";

const CID = "z4W2jXDAE4ZM8yrBS1ThzzKkDLRPEiNPxDYBGA5mGPBdPKZ8pYP";

function endlessBody(counter) {
  return new ReadableStream({
    pull(controller) {
      counter.chunks += 1;
      controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
}

test("a body with no Content-Length stops being read once it passes maxBytes", async () => {
  const counter = { chunks: 0 };
  const client = new StorageClient("http://127.0.0.1:1", {
    fetchImpl: async () => new Response(endlessBody(counter), { status: 200 }),
  });
  await assert.rejects(client.download(CID, { maxBytes: 1024 * 1024 }), /exceeds limit/);
  assert.ok(counter.chunks <= 20, `read ${counter.chunks} chunks`);
});

test("a Content-Length over maxBytes is refused before reading", async () => {
  const counter = { chunks: 0 };
  const client = new StorageClient("http://127.0.0.1:1", {
    fetchImpl: async () =>
      new Response(endlessBody(counter), { status: 200, headers: { "content-length": String(50 * 1024 * 1024) } }),
  });
  await assert.rejects(client.download(CID, { maxBytes: 1024 * 1024 }), /exceeds limit/);
  assert.ok(counter.chunks <= 2, `read ${counter.chunks} chunks`);
});

test("a body under the limit still downloads whole", async () => {
  const bytes = new Uint8Array(3000).fill(7);
  const client = new StorageClient("http://127.0.0.1:1", { fetchImpl: async () => new Response(bytes, { status: 200 }) });
  const got = await client.download(CID, { maxBytes: 4096 });
  assert.equal(got.bytes.length, 3000);
});

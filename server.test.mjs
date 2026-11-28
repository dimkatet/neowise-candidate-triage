import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createAppServer } from "./server.mjs";

describe("POST /api/triage", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = createAppServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  async function postRaw(body) {
    const response = await fetch(`${baseUrl}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return { status: response.status, json: await response.json() };
  }

  it("returns 200 ready with valid topic and draft for normal input", async () => {
    const res = await postRaw(JSON.stringify({ text: "Подскажите условия доставки" }));
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "ready");
    assert.equal(res.json.topic, "delivery");
    assert.equal(typeof res.json.draft, "string");
    assert.ok(res.json.draft.trim().length > 0);
  });

  it("returns 400 invalid_input for empty, whitespace, missing, non-string, or malformed JSON", async () => {
    const badPayloads = [
      "{not-json",
      "null",
      "[]",
      JSON.stringify({}),
      JSON.stringify({ text: 123 }),
      JSON.stringify({ text: "" }),
      JSON.stringify({ text: "   \n\t " }),
    ];

    for (const payload of badPayloads) {
      const res = await postRaw(payload);
      assert.equal(res.status, 400, `Expected 400 for payload: ${payload}`);
      assert.deepEqual(res.json, { status: "invalid_input" });
    }
  });

  it("returns 200 manual_review within ~300ms on model timeout", async () => {
    const startedAt = performance.now();
    const res = await postRaw(JSON.stringify({ text: "Заявка [timeout]" }));
    const elapsedMs = performance.now() - startedAt;

    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { status: "manual_review", topic: null, draft: null });
    assert.ok(elapsedMs < 700, `Expected timeout around 300ms, took ${elapsedMs.toFixed(1)}ms`);
  });

  for (const tag of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    it(`returns 200 manual_review on model failure scenario ${tag}`, async () => {
      const res = await postRaw(JSON.stringify({ text: `Заявка ${tag}` }));
      assert.equal(res.status, 200);
      assert.deepEqual(res.json, { status: "manual_review", topic: null, draft: null });
    });
  }
});

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
const AI_TIMEOUT_MS = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function manualReview(response) {
  return json(response, 200, { status: "manual_review", topic: null, draft: null });
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function validateModelResult(rawOutput) {
  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  if (!ALLOWED_TOPICS.has(parsed.topic)) {
    return null;
  }
  if (typeof parsed.draft !== "string" || parsed.draft.trim().length === 0) {
    return null;
  }

  return { topic: parsed.topic, draft: parsed.draft };
}

async function handleTriage(request, response, { classifyFn, timeoutMs }) {
  const body = await readJsonBody(request);
  if (!body || typeof body.text !== "string" || body.text.trim().length === 0) {
    return json(response, 400, { status: "invalid_input" });
  }

  let rawOutput;
  try {
    rawOutput = await classifyFn(body.text, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return manualReview(response);
  }

  const validated = validateModelResult(rawOutput);
  if (!validated) {
    return manualReview(response);
  }

  return json(response, 200, { status: "ready", ...validated });
}

export function createAppServer({ classifyFn = classify, timeoutMs = AI_TIMEOUT_MS } = {}) {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response, { classifyFn, timeoutMs });
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  createAppServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}

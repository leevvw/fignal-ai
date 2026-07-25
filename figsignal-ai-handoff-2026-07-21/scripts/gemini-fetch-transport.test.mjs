import assert from "node:assert/strict";
import test from "node:test";

import { FetchGeminiTransport } from "../app/api/analyze/providers/gemini/fetch-gemini-transport.ts";
import {
  GEMINI_TRANSPORT_ERROR_CODE_VALUES,
  GeminiTransportError,
} from "../app/api/analyze/providers/gemini/gemini-transport.ts";

const TEST_API_KEY = "test-only-not-a-real-gemini-key";

function generateRequest(overrides = {}) {
  return {
    model: "gemini-test-model",
    systemInstruction: "Return structured observations.",
    userContent: [
      { text: "first text" },
      { inlineData: { mimeType: "image/png", data: "AQID" } },
      { text: "last text" },
    ],
    generationConfig: {
      maxOutputTokens: 4096,
      temperature: 0.1,
      responseMimeType: "application/json",
      responseJsonSchema: { type: "object" },
    },
    timeoutMs: 1_000,
    ...overrides,
  };
}

function jsonResponse(payload, init = {}) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function captureFetch(response = jsonResponse({ candidates: [] })) {
  const calls = [];
  return {
    calls,
    fetchFn: async (...args) => {
      calls.push(args);
      return response;
    },
  };
}

function transport(fetchFn, options = {}) {
  return new FetchGeminiTransport({
    apiKey: TEST_API_KEY,
    fetchFn,
    endpointBaseUrl: "https://gemini.test/v1beta/",
    ...options,
  });
}

async function rejectsWithCode(action, code) {
  await assert.rejects(
    action,
    (error) => error instanceof GeminiTransportError && error.code === code,
  );
}

test("transport error codes have one complete runtime registry", () => {
  assert.deepEqual(GEMINI_TRANSPORT_ERROR_CODE_VALUES, [
    "not_configured",
    "authentication_failed",
    "rate_limited",
    "invalid_request",
    "timeout",
    "unavailable",
    "invalid_response",
  ]);
});

test("generate maps endpoint, headers, body, and part order without transport-only fields", async () => {
  const expected = { candidates: [{ finishReason: "STOP" }] };
  const captured = captureFetch(jsonResponse(expected));
  const result = await transport(captured.fetchFn).generate(generateRequest());

  assert.deepEqual(result, expected);
  assert.equal(captured.calls.length, 1);
  const [url, init] = captured.calls[0];
  assert.equal(url, "https://gemini.test/v1beta/models/gemini-test-model:generateContent");
  assert.equal(init.method, "POST");
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.headers["x-goog-api-key"], TEST_API_KEY);
  assert.ok(init.signal instanceof AbortSignal);

  const body = JSON.parse(init.body);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: "Return structured observations." }] });
  assert.deepEqual(body.contents, [{ role: "user", parts: generateRequest().userContent }]);
  assert.deepEqual(body.generationConfig, generateRequest().generationConfig);
  for (const forbidden of ["apiKey", "timeoutMs", "model", "endpointBaseUrl"]) {
    assert.equal(Object.hasOwn(body, forbidden), false);
  }
  assert.equal(url.includes(TEST_API_KEY), false);
  assert.equal(init.body.includes(TEST_API_KEY), false);
});

test("model path removes one models prefix and URL-encodes the remaining model", async () => {
  const captured = captureFetch();
  await transport(captured.fetchFn).generate(generateRequest({ model: " models/gemini test/preview " }));
  assert.equal(
    captured.calls[0][0],
    "https://gemini.test/v1beta/models/gemini%20test%2Fpreview:generateContent",
  );
  assert.equal(captured.calls[0][0].includes("models/models/"), false);
});

test("non-2xx statuses map to safe transport codes", async () => {
  const cases = [
    [400, "invalid_request"],
    [404, "invalid_request"],
    [422, "invalid_request"],
    [401, "authentication_failed"],
    [403, "authentication_failed"],
    [429, "rate_limited"],
    [500, "unavailable"],
    [503, "unavailable"],
    [418, "unavailable"],
  ];
  for (const [status, code] of cases) {
    const rawBody = `test-only-upstream-body-${status}`;
    const fetchFn = async () => new Response(rawBody, { status });
    await assert.rejects(
      () => transport(fetchFn).generate(generateRequest()),
      (error) => error instanceof GeminiTransportError
        && error.code === code
        && error.cause?.status === status
        && !error.message.includes(rawBody)
        && !error.message.includes(TEST_API_KEY)
        && !JSON.stringify(error).includes(TEST_API_KEY)
        && !JSON.stringify(error).includes(rawBody),
    );
  }
});

test("successful non-JSON response maps to invalid_response safely", async () => {
  const rawBody = "test-only-not-json-response";
  const fetchFn = async () => new Response(rawBody, { status: 200 });
  await assert.rejects(
    () => transport(fetchFn).generate(generateRequest()),
    (error) => error instanceof GeminiTransportError
      && error.code === "invalid_response"
      && !error.message.includes(rawBody)
      && !error.message.includes(TEST_API_KEY)
      && !JSON.stringify(error).includes(rawBody),
  );
});

test("fetch rejection maps to unavailable without exposing credentials", async () => {
  const fetchFn = async () => {
    throw new TypeError("test-only-network-failure");
  };
  await assert.rejects(
    () => transport(fetchFn).generate(generateRequest()),
    (error) => error instanceof GeminiTransportError
      && error.code === "unavailable"
      && !error.message.includes(TEST_API_KEY)
      && !JSON.stringify(error).includes(TEST_API_KEY),
  );
});

test("timeout aborts the fetch and maps to timeout", async () => {
  let receivedSignal;
  const fetchFn = async (_url, init) => {
    receivedSignal = init.signal;
    return await new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    });
  };
  await rejectsWithCode(
    () => transport(fetchFn).generate(generateRequest({ timeoutMs: 5 })),
    "timeout",
  );
  assert.equal(receivedSignal.aborted, true);
});

test("timer is cleared after successful completion", async () => {
  const originalClearTimeout = globalThis.clearTimeout;
  let cleared = false;
  globalThis.clearTimeout = (timerId) => {
    cleared = true;
    return originalClearTimeout(timerId);
  };
  try {
    await transport(async () => jsonResponse({ ok: true })).generate(generateRequest());
    assert.equal(cleared, true);
  } finally {
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test("empty API key, empty model, and invalid timeout fail before fetch", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return jsonResponse({});
  };
  await rejectsWithCode(
    () => transport(fetchFn, { apiKey: "   " }).generate(generateRequest()),
    "not_configured",
  );
  await rejectsWithCode(
    () => transport(fetchFn).generate(generateRequest({ model: " models/ " })),
    "invalid_request",
  );
  for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "1000"]) {
    await rejectsWithCode(
      () => transport(fetchFn).generate(generateRequest({ timeoutMs })),
      "invalid_request",
    );
  }
  assert.equal(calls, 0);
});

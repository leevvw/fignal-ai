import assert from "node:assert/strict";
import test from "node:test";

import { AIProviderError } from "../app/api/analyze/providers/ai-provider.ts";
import { parseGeminiObservationResponse } from "../app/api/analyze/providers/gemini/gemini-response-parser.ts";

const payload = { observations: [], referenceMatches: [] };

function response(parts, finishReason = "STOP") {
  return { candidates: [{ finishReason, content: { parts } }] };
}

function invalidResponse(action, expectedMessage) {
  assert.throws(
    action,
    (error) => error instanceof AIProviderError
      && error.code === "invalid_response"
      && error.message === expectedMessage
      && error.diagnostic?.stage === "response_parsing"
      && error.diagnostic.issues.length === 0,
  );
}

test("parser accepts STOP and combines multiple JSON text parts", () => {
  const text = JSON.stringify(payload);
  const result = parseGeminiObservationResponse(response([
    { text: text.slice(0, 20) },
    { inlineData: { mimeType: "image/png", data: "AQ==" } },
    { text: text.slice(20) },
  ]));
  assert.deepEqual(result, payload);
});

test("parser removes a JSON markdown fence", () => {
  const result = parseGeminiObservationResponse(response([{
    text: `\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n`,
  }]));
  assert.deepEqual(result, payload);
});

test("parser falls back to the first and last JSON object braces", () => {
  const result = parseGeminiObservationResponse(response([{
    text: `Model preface ${JSON.stringify(payload)} trailing note`,
  }]));
  assert.deepEqual(result, payload);
});

test("parser rejects missing candidates and empty text safely", () => {
  invalidResponse(
    () => parseGeminiObservationResponse({ candidates: [] }),
    "Provider returned no response candidate.",
  );
  invalidResponse(
    () => parseGeminiObservationResponse(response([{ text: "   " }])),
    "Provider returned an empty response.",
  );
});

test("parser rejects MAX_TOKENS and other abnormal finish reasons", () => {
  invalidResponse(
    () => parseGeminiObservationResponse(response([{ text: "{}" }], "MAX_TOKENS")),
    "Provider response was truncated.",
  );
  invalidResponse(
    () => parseGeminiObservationResponse(response([{ text: "{}" }], "SAFETY")),
    "Provider response did not complete normally.",
  );
});

test("parser rejects missing, null, and non-string finish reasons", () => {
  const missing = { candidates: [{ content: { parts: [{ text: "{}" }] } }] };
  invalidResponse(
    () => parseGeminiObservationResponse(missing),
    "Provider response did not complete normally.",
  );
  for (const finishReason of [null, 123]) {
    invalidResponse(
      () => parseGeminiObservationResponse(response([{ text: "{}" }], finishReason)),
      "Provider response did not complete normally.",
    );
  }
});

test("parser rejects invalid JSON without exposing raw text in its message", () => {
  const sensitiveRawText = "not-json test-only-sensitive-payload";
  assert.throws(
    () => parseGeminiObservationResponse(response([{ text: sensitiveRawText }])),
    (error) => error instanceof AIProviderError
      && error.code === "invalid_response"
      && error.diagnostic?.stage === "response_parsing"
      && !error.message.includes(sensitiveRawText),
  );
});

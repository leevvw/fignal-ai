import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import test from "node:test";

import {
  AIProviderError,
  createAIProviderDiagnostic,
} from "../app/api/analyze/providers/ai-provider.ts";
import {
  GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";
import {
  GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID,
  GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_SKIP_MESSAGE,
  createGeminiModelObservationSmokeRequest,
  createGeminiModelObservationSmokeResolver,
  createSyntheticPngBytes,
  runGeminiModelObservationLiveSmoke,
} from "./lib/gemini-model-observation-live-smoke.mjs";

const execFileAsync = promisify(execFile);
const TEST_MODEL = "explicit-test-model";

function validResponse(request, overrides = {}) {
  return {
    analysisId: request.analysisId,
    observations: [{
      imageId: request.images[0].imageId,
      evidenceKey: "boxFront",
      status: "match",
      quality: {
        readable: true,
        issues: ["none"],
        recaptureNeeded: false,
      },
      identityCheck: {
        status: "unclear",
        observedProductNumber: null,
        observedProductName: null,
        reason: "The synthetic image does not establish product identity.",
      },
      textIntegrity: "unclear",
      signals: [],
      narrative: {
        title: "No clear concern observed",
        visibleEvidence: "SECRET_NARRATIVE_VALUE",
        reason: "No clear signal was derived from this synthetic input.",
        userAction: null,
      },
    }],
    referenceMatches: [],
    modelExecution: {
      provider: "google",
      modelName: TEST_MODEL,
      modelVersion: null,
      promptVersion: GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
      knowledgeVersion: "model-observation-live-smoke-knowledge-1",
      completedAt: "2026-07-25T00:00:01.000Z",
    },
    contractVersion: request.contractVersion,
    ...overrides,
  };
}

function capture() {
  const output = [];
  const errors = [];
  return {
    output,
    errors,
    writeOutput: (value) => output.push(value),
    writeError: (value) => errors.push(value),
  };
}

test("without opt-in the provider factory and fetch boundary are never created", async () => {
  const logs = capture();
  let factoryCalls = 0;
  const result = await runGeminiModelObservationLiveSmoke({
    env: {},
    createProvider: async () => {
      factoryCalls += 1;
      throw new Error("must not run");
    },
    ...logs,
  });
  assert.equal(result.status, "skipped");
  assert.equal(factoryCalls, 0);
  assert.deepEqual(logs.output, [
    GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_SKIP_MESSAGE,
  ]);
  assert.deepEqual(logs.errors, []);
});

test("missing key or model fails before provider creation", async () => {
  for (const env of [
    {
      RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE: "true",
      GEMINI_MODEL: TEST_MODEL,
    },
    {
      RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE: "true",
      GEMINI_API_KEY: "test-key-not-real",
    },
  ]) {
    const logs = capture();
    let factoryCalls = 0;
    const result = await runGeminiModelObservationLiveSmoke({
      env,
      createProvider: async () => {
        factoryCalls += 1;
      },
      ...logs,
    });
    assert.equal(result.status, "failed");
    assert.equal(result.output.code, "not_configured");
    assert.equal(factoryCalls, 0);
    assert.equal(logs.errors[0].includes("test-key-not-real"), false);
  }
});

test("synthetic request contains one neutral boxFront image and no answer labels", () => {
  const request = createGeminiModelObservationSmokeRequest(1_700_000_000_000);
  assert.equal(request.images.length, 1);
  assert.deepEqual(
    {
      imageId: request.images[0].imageId,
      evidenceKey: request.images[0].evidenceKey,
      mimeType: request.images[0].mimeType,
    },
    {
      imageId: "synthetic-box-front",
      evidenceKey: "boxFront",
      mimeType: "image/png",
    },
  );
  assert.deepEqual(request.references, {
    officialProductReferences: [],
    reviewedCases: [],
  });
  const serialized = JSON.stringify(request);
  for (const forbidden of ["authentic", "counterfeit", "user", "R2"]) {
    assert.equal(serialized.toLowerCase().includes(forbidden.toLowerCase()), false);
  }
});

test("synthetic PNG is resolved only from memory through its opaque ID", async () => {
  const bytes = createSyntheticPngBytes();
  assert.deepEqual(Array.from(bytes.slice(0, 8)), [
    137, 80, 78, 71, 13, 10, 26, 10,
  ]);
  const resolver = createGeminiModelObservationSmokeResolver(bytes);
  const resolved = await resolver.resolve({
    type: "internalReference",
    referenceId: GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID,
  });
  assert.equal(resolved.mimeType, "image/png");
  assert.notEqual(resolved.bytes, bytes);
  assert.deepEqual(resolved.bytes, bytes);
  await assert.rejects(() => resolver.resolve({
    type: "internalReference",
    referenceId: "unknown",
  }));
});

test("fake Provider success prints only the safe one-line summary", async () => {
  const logs = capture();
  let analyzeCalls = 0;
  const result = await runGeminiModelObservationLiveSmoke({
    env: {
      RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE: "true",
      GEMINI_API_KEY: "test-key-not-real",
      GEMINI_MODEL: TEST_MODEL,
    },
    timestamp: 1_700_000_000_000,
    createProvider: async ({ request }) => ({
      async analyze(receivedRequest) {
        analyzeCalls += 1;
        assert.equal(receivedRequest, request);
        return validResponse(request);
      },
    }),
    ...logs,
  });
  assert.equal(result.status, "success");
  assert.equal(analyzeCalls, 1);
  assert.equal(logs.output.length, 1);
  assert.deepEqual(JSON.parse(logs.output[0]), {
    analysisId: "gemini-model-observation-live-smoke-1700000000000",
    observationCount: 1,
    provider: "google",
    modelName: TEST_MODEL,
    promptVersion: GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
    contractVersion: "model-observation-live-smoke-contract-1",
  });
  const text = logs.output[0];
  for (const forbidden of [
    "SECRET_NARRATIVE_VALUE",
    "test-key-not-real",
    "inlineData",
    "rawPayload",
    GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID,
  ]) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
});

test("failure output exposes only safe error code and sanitized path-code issues", async () => {
  const logs = capture();
  const secret = "SECRET_CAUSE_VALUE";
  const result = await runGeminiModelObservationLiveSmoke({
    env: {
      RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE: "true",
      GEMINI_API_KEY: "test-key-not-real",
      GEMINI_MODEL: TEST_MODEL,
    },
    createProvider: async () => ({
      async analyze() {
        throw new AIProviderError(
          "invalid_response",
          "Safe public message.",
          {
            cause: new Error(secret),
            diagnostic: createAIProviderDiagnostic("payload_validation", [
              {
                path: "$.observations[0].signals[0].signalCode",
                code: "unknown_signal_code_removed",
                message: secret,
                value: secret,
              },
            ]),
          },
        );
      },
    }),
    ...logs,
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.output, {
    error: "AIProviderError",
    code: "invalid_response",
    diagnostic: {
      stage: "payload_validation",
      issues: [{
        path: "$.observations[0].signals[0].signalCode",
        code: "unknown_signal_code_removed",
      }],
    },
  });
  const text = logs.errors[0];
  assert.equal(text.includes(secret), false);
  assert.equal(text.includes("message"), false);
  assert.equal(text.includes("cause"), false);
  assert.equal(text.includes("stack"), false);
});

test("one smoke run invokes Provider analyze at most once even on failure", async () => {
  let calls = 0;
  const result = await runGeminiModelObservationLiveSmoke({
    env: {
      RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE: "true",
      GEMINI_API_KEY: "test-key-not-real",
      GEMINI_MODEL: TEST_MODEL,
    },
    createProvider: async () => ({
      async analyze() {
        calls += 1;
        throw new AIProviderError("unavailable", "Safe failure.");
      },
    }),
    writeOutput: () => {},
    writeError: () => {},
  });
  assert.equal(result.status, "failed");
  assert.equal(calls, 1);
});

test("v3 smoke source never imports or falls back to the Legacy Provider", async () => {
  const files = [
    new URL("./gemini-model-observation-live-smoke.mjs", import.meta.url),
    new URL("./lib/gemini-model-observation-live-smoke.mjs", import.meta.url),
  ];
  const source = (await Promise.all(
    files.map((file) => readFile(file, "utf8")),
  )).join("\n");
  assert.equal(source.includes("GeminiAIProvider"), false);
  assert.equal(source.includes("gemini-live-smoke.mjs"), false);
  assert.equal(source.includes("gemini-ai-provider.ts"), false);
  assert.match(source, /GeminiModelObservationAIProvider/);
});

test("default CLI execution skips safely without making a live call", async () => {
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    ["scripts/gemini-model-observation-live-smoke.mjs"],
    {
      cwd: new URL("..", import.meta.url),
      env: {
        PATH: process.env.PATH,
      },
    },
  );
  assert.equal(stdout.trim(), GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_SKIP_MESSAGE);
  assert.equal(stderr, "");
});

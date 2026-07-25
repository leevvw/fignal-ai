import assert from "node:assert/strict";

import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIObservationResponse } from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import { GeminiAIProvider } from "../app/api/analyze/providers/gemini/gemini-ai-provider.ts";
import { FetchGeminiTransport } from "../app/api/analyze/providers/gemini/fetch-gemini-transport.ts";

if (process.env.RUN_GEMINI_LIVE_SMOKE !== "true") {
  console.log("Gemini live smoke skipped. Set RUN_GEMINI_LIVE_SMOKE=true to opt in.");
  process.exit(0);
}

const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
const model = process.env.GEMINI_MODEL?.trim() ?? "";
if (!apiKey || !model) {
  console.error("Gemini live smoke configuration_error: GEMINI_API_KEY and GEMINI_MODEL are required.");
  process.exit(1);
}

const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const pngBytes = Uint8Array.from(atob(pngBase64), (character) => character.charCodeAt(0));
const assetReferenceId = "live-smoke-memory-image";

const requestResult = validateAIAnalysisRequest({
  analysisId: `gemini-live-smoke-${Date.now()}`,
  specimenId: null,
  product: {
    productId: "live-smoke-product",
    nendoroidNumber: "test",
    name: "Synthetic smoke-test product",
    localizedNames: {},
    characterName: "Synthetic test character",
    seriesName: null,
    manufacturer: "Synthetic test manufacturer",
    edition: null,
    release: null,
    janCode: null,
    expectedAccessories: [],
  },
  images: [{
    imageId: "live-smoke-image",
    evidenceKey: "boxFront",
    requirement: "required",
    mimeType: "image/png",
    asset: { type: "internalReference", referenceId: assetReferenceId },
  }],
  references: { officialProductReferences: [], reviewedCases: [] },
  contractVersion: "live-smoke-contract-1",
  policyVersion: "live-smoke-policy-1",
  requestedAt: new Date().toISOString(),
});
assert.equal(requestResult.success, true, "The local smoke request must satisfy the request contract.");

const resolver = {
  async resolve(asset) {
    if (asset.referenceId !== assetReferenceId) throw new Error("Unknown smoke-test asset.");
    return { mimeType: "image/png", bytes: pngBytes };
  },
};

try {
  const provider = new GeminiAIProvider({
    resolver,
    transport: new FetchGeminiTransport({ apiKey }),
    model,
    promptVersion: "live-smoke-prompt-1",
    knowledgeVersion: null,
    timeoutMs: 60_000,
  });
  const response = await provider.analyze(requestResult.data);
  assert.equal(validateAIObservationResponse(response, requestResult.data).success, true);
  console.log(JSON.stringify({
    analysisId: response.analysisId,
    observationCount: response.observations.length,
    provider: response.modelExecution.provider,
    modelName: response.modelExecution.modelName,
    contractVersion: response.contractVersion,
  }));
} catch (error) {
  console.error(JSON.stringify({
    error: error instanceof Error ? error.name : "UnknownError",
    code: error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "unknown",
  }));
  process.exitCode = 1;
}

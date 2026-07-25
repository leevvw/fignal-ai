import assert from "node:assert/strict";
import test from "node:test";

import { getImageRequirement } from "../app/api/analyze/contracts/common.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIObservationResponse } from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import { AssetResolutionError } from "../app/api/analyze/assets/asset-resolver.ts";
import { AIProviderError } from "../app/api/analyze/providers/ai-provider.ts";
import {
  GEMINI_USER_IMAGE_MAX_BYTES,
  GeminiAIProvider,
  encodeBytesToBase64,
} from "../app/api/analyze/providers/gemini/gemini-ai-provider.ts";
import { GeminiTransportError } from "../app/api/analyze/providers/gemini/gemini-transport.ts";

const FIXED_TIME = "2026-07-22T21:00:00+09:00";

function image(imageId, evidenceKey, referenceId = `storage-${imageId}`) {
  return {
    imageId,
    evidenceKey,
    requirement: getImageRequirement(evidenceKey),
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId },
  };
}

function requestValue(images = [image("image-box-front", "boxFront", "private-user-asset")]) {
  return {
    analysisId: "analysis-gemini-1",
    specimenId: null,
    product: {
      productId: "product-1",
      nendoroidNumber: "1",
      name: "Test Product",
      localizedNames: {},
      characterName: "Test Character",
      seriesName: null,
      manufacturer: "Test Manufacturer",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [
        {
          referenceId: "official-1",
          sourceType: "manufacturer",
          sourceUrl: "https://source.example/test-only-private-page",
          imageRole: "boxFront",
          edition: null,
          asset: { type: "internalReference", referenceId: "private-official-asset" },
          observations: [],
        },
        {
          referenceId: "official-text-only",
          sourceType: "licensor",
          sourceUrl: null,
          imageRole: "productOverview",
          edition: null,
          asset: null,
          observations: [],
        },
      ],
      reviewedCases: [{
        caseId: "case-1",
        productId: "product-1",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [{
          assetId: "case-asset-1",
          imageRole: "facePaint",
          objectRole: "counterfeit",
          asset: { type: "internalReference", referenceId: "private-case-asset" },
        }],
      }],
    },
    contractVersion: "gemini-contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T20:30:00+09:00",
  };
}

function request(images) {
  const result = validateAIAnalysisRequest(requestValue(images));
  assert.equal(result.success, true);
  return result.data;
}

function observationPayload(analysisRequest = request()) {
  return {
    observations: analysisRequest.images.map((item) => ({
      imageId: item.imageId,
      evidenceKey: item.evidenceKey,
      status: "match",
      quality: { readable: true, issues: ["none"], recaptureNeeded: false },
      identityCheck: {
        status: "unclear",
        observedProductNumber: null,
        observedProductName: null,
        reason: "Identity is not asserted by the test response.",
      },
      textIntegrity: ["facePaint", "figureFull", "accessories"].includes(item.evidenceKey)
        ? "not_applicable"
        : "coherent",
      signals: [],
      narrative: {
        title: "Image observation",
        visibleEvidence: "The requested region is visible.",
        reason: "No clear risk signal is present in the test response.",
        userAction: null,
      },
    })),
    referenceMatches: [],
  };
}

function geminiResponse(payload) {
  return {
    candidates: [{
      finishReason: "STOP",
      content: { parts: [{ text: JSON.stringify(payload) }] },
    }],
  };
}

class StubResolver {
  constructor(assets = new Map()) {
    this.assets = assets;
    this.calls = [];
  }

  async resolve(asset) {
    this.calls.push(asset.referenceId);
    const value = this.assets.get(asset.referenceId);
    if (value instanceof Error) throw value;
    if (!value) throw new AssetResolutionError("not_found", "Asset was not found.");
    return value;
  }
}

class FakeTransport {
  constructor(result) {
    this.result = result;
    this.calls = [];
  }

  async generate(value) {
    this.calls.push(value);
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

function dependencies(analysisRequest, transportResult = geminiResponse(observationPayload(analysisRequest))) {
  const resolver = new StubResolver(new Map([
    ["private-user-asset", { mimeType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }],
    ["private-official-asset", { mimeType: "image/png", bytes: new Uint8Array([4]) }],
    ["private-case-asset", { mimeType: "image/webp", bytes: new Uint8Array([5, 6]) }],
  ]));
  const transport = new FakeTransport(transportResult);
  const provider = new GeminiAIProvider({
    resolver,
    transport,
    model: "gemini-test-model",
    modelVersion: "model-version-test",
    promptVersion: "prompt-version-test",
    knowledgeVersion: "knowledge-version-test",
    clock: () => FIXED_TIME,
    timeoutMs: 12_345,
  });
  return { resolver, transport, provider };
}

test("GeminiAIProvider resolves all assets and returns a complete validated response", async () => {
  const analysisRequest = request();
  const { resolver, transport, provider } = dependencies(analysisRequest);
  const response = await provider.analyze(analysisRequest);

  assert.equal(transport.calls.length, 1);
  assert.deepEqual(resolver.calls, [
    "private-user-asset",
    "private-official-asset",
    "private-case-asset",
  ]);
  assert.equal(response.analysisId, analysisRequest.analysisId);
  assert.equal(response.contractVersion, analysisRequest.contractVersion);
  assert.equal(validateAIObservationResponse(response, analysisRequest).success, true);
  assert.equal(Object.hasOwn(response, "verdict"), false);
  assert.equal(Object.hasOwn(response, "confidence"), false);
  assert.equal(Object.hasOwn(response, "summary"), false);
});

test("Gemini content contains safe role markers and inline Base64 without storage references or source URL", async () => {
  const analysisRequest = request();
  const { transport, provider } = dependencies(analysisRequest);
  await provider.analyze(analysisRequest);
  const generated = transport.calls[0];
  const text = generated.userContent.flatMap((part) => typeof part.text === "string" ? [part.text] : []).join("\n");
  const inlineData = generated.userContent.flatMap((part) => part.inlineData ? [part.inlineData] : []);

  assert.match(text, /\[USER_IMAGE\][\s\S]*imageId=image-box-front[\s\S]*evidenceKey=boxFront/);
  assert.match(text, /\[OFFICIAL_REFERENCE_IMAGE\][\s\S]*referenceId=official-1[\s\S]*imageRole=boxFront/);
  assert.match(text, /\[REVIEWED_CASE_IMAGE\][\s\S]*caseId=case-1[\s\S]*assetId=case-asset-1/);
  for (const forbidden of [
    "private-user-asset",
    "private-official-asset",
    "private-case-asset",
    "https://source.example/test-only-private-page",
  ]) {
    assert.equal(text.includes(forbidden), false);
  }
  assert.deepEqual(inlineData, [
    { mimeType: "image/jpeg", data: "AQID" },
    { mimeType: "image/png", data: "BA==" },
    { mimeType: "image/webp", data: "BQY=" },
  ]);
});

test("transport receives model, timeout, system prompt, and dynamic Schema exactly once", async () => {
  const analysisRequest = request();
  const { transport, provider } = dependencies(analysisRequest);
  await provider.analyze(analysisRequest);
  const generated = transport.calls[0];

  assert.equal(generated.model, "gemini-test-model");
  assert.equal(generated.timeoutMs, 12_345);
  assert.match(generated.systemInstruction, /Do not output a final verdict/);
  assert.match(generated.systemInstruction, /match means only that no clear concern was directly observed/);
  assert.match(generated.systemInstruction, /match never means authentic, genuine, official, verified/);
  assert.match(generated.systemInstruction, /When product\.janCode is null, do not claim/);
  assert.match(generated.systemInstruction, /Do not infer textIntegrity=coherent for small text/);
  assert.match(generated.systemInstruction, /Set signal\.expectedValue only when it is exactly grounded/);
  const variants = generated.generationConfig.responseJsonSchema
    .properties.observations.items.oneOf;
  assert.deepEqual(variants[0].properties.imageId.enum, ["image-box-front"]);
  assert.deepEqual(variants[0].properties.evidenceKey.enum, ["boxFront"]);
});

test("model execution uses injected server configuration and clock", async () => {
  const analysisRequest = request();
  const { provider } = dependencies(analysisRequest);
  const response = await provider.analyze(analysisRequest);
  assert.deepEqual(response.modelExecution, {
    provider: "google",
    modelName: "gemini-test-model",
    modelVersion: "model-version-test",
    promptVersion: "prompt-version-test",
    knowledgeVersion: "knowledge-version-test",
    completedAt: FIXED_TIME,
  });
});

test("known bytes use runtime-neutral Base64 encoding", () => {
  assert.equal(encodeBytesToBase64(new Uint8Array([0])), "AA==");
  assert.equal(encodeBytesToBase64(new Uint8Array([1, 2])), "AQI=");
  assert.equal(encodeBytesToBase64(new Uint8Array([1, 2, 3])), "AQID");
  assert.throws(
    () => encodeBytesToBase64(new Uint8Array()),
    (error) => error instanceof AIProviderError && error.code === "internal_error",
  );
});

test("model-controlled server metadata and invalid payloads map to invalid_response", async () => {
  const analysisRequest = request();
  const withMetadata = { ...observationPayload(analysisRequest), analysisId: "model-value" };
  const metadataProvider = dependencies(analysisRequest, geminiResponse(withMetadata)).provider;
  await assert.rejects(
    metadataProvider.analyze(analysisRequest),
    (error) => error instanceof AIProviderError
      && error.code === "invalid_response"
      && error.diagnostic?.stage === "payload_validation"
      && error.diagnostic.issues.some((issue) =>
        issue.path === "$.analysisId" && issue.code === "unknown_field"
      ),
  );

  const invalidPayload = observationPayload(analysisRequest);
  invalidPayload.observations[0].evidenceKey = "facePaint";
  const invalidProvider = dependencies(analysisRequest, geminiResponse(invalidPayload)).provider;
  await assert.rejects(
    invalidProvider.analyze(analysisRequest),
    (error) => error instanceof AIProviderError
      && error.code === "invalid_response"
      && error.diagnostic?.stage === "payload_validation"
      && error.diagnostic.issues.some((issue) =>
        issue.path === "$.observations[0].evidenceKey"
        && issue.code === "evidence_key_mismatch"
      ),
  );
});

test("asset resolution errors map to unavailable", async () => {
  const analysisRequest = request();
  const resolver = new StubResolver(new Map([[
    "private-user-asset",
    new AssetResolutionError("access_denied", "Asset access was denied."),
  ]]));
  const provider = new GeminiAIProvider({
    resolver,
    transport: new FakeTransport(geminiResponse(observationPayload(analysisRequest))),
    model: "gemini-test-model",
    clock: () => FIXED_TIME,
  });
  await assert.rejects(
    provider.analyze(analysisRequest),
    (error) => error instanceof AIProviderError
      && error.code === "unavailable"
      && error.cause instanceof AssetResolutionError,
  );
});

test("MIME mismatch, empty bytes, and transmission limit violations map to internal_error", async () => {
  const analysisRequest = requestValue();
  analysisRequest.references.officialProductReferences = [];
  analysisRequest.references.reviewedCases = [];
  const validated = validateAIAnalysisRequest(analysisRequest);
  assert.equal(validated.success, true);

  for (const resolved of [
    { mimeType: "image/png", bytes: new Uint8Array([1]) },
    { mimeType: "image/jpeg", bytes: new Uint8Array() },
    { mimeType: "image/jpeg", bytes: new Uint8Array(GEMINI_USER_IMAGE_MAX_BYTES + 1) },
  ]) {
    const resolver = new StubResolver(new Map([["private-user-asset", resolved]]));
    const provider = new GeminiAIProvider({
      resolver,
      transport: new FakeTransport(geminiResponse(observationPayload(validated.data))),
      model: "gemini-test-model",
      clock: () => FIXED_TIME,
    });
    await assert.rejects(
      provider.analyze(validated.data),
      (error) => error instanceof AIProviderError && error.code === "internal_error",
    );
  }
});

test("transport failures preserve safe provider error distinctions without retries", async () => {
  const analysisRequest = request();
  const mappings = [
    ["not_configured", "not_configured"],
    ["authentication_failed", "authentication_failed"],
    ["rate_limited", "rate_limited"],
    ["invalid_request", "internal_error"],
    ["timeout", "timeout"],
    ["unavailable", "unavailable"],
    ["invalid_response", "invalid_response"],
  ];
  for (const [transportCode, providerCode] of mappings) {
    const transportError = new GeminiTransportError(transportCode, "Safe transport failure.");
    const { transport, provider } = dependencies(analysisRequest, transportError);
    await assert.rejects(
      provider.analyze(analysisRequest),
      (error) => error instanceof AIProviderError
        && error.code === providerCode
        && error.cause === transportError,
    );
    assert.equal(transport.calls.length, 1);
  }
});

test("missing model is not_configured and invalid Adapter clock fails final validation", async () => {
  const analysisRequest = request();
  const base = dependencies(analysisRequest);
  const missingModel = new GeminiAIProvider({
    resolver: base.resolver,
    transport: base.transport,
    model: "   ",
  });
  await assert.rejects(
    missingModel.analyze(analysisRequest),
    (error) => error instanceof AIProviderError && error.code === "not_configured",
  );

  const invalidClock = new GeminiAIProvider({
    resolver: base.resolver,
    transport: new FakeTransport(geminiResponse(observationPayload(analysisRequest))),
    model: "gemini-test-model",
    clock: () => "not-a-datetime",
  });
  await assert.rejects(
    invalidClock.analyze(analysisRequest),
    (error) => error instanceof AIProviderError
      && error.code === "invalid_response"
      && error.diagnostic?.stage === "response_validation"
      && error.diagnostic.issues.some((issue) =>
        issue.path === "$.modelExecution.completedAt"
        && issue.code === "invalid_datetime"
      ),
  );
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  getImageRequirement,
} from "../app/api/analyze/contracts/common.ts";
import {
  validateAIAnalysisRequest,
} from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  AssetResolutionError,
} from "../app/api/analyze/assets/asset-resolver.ts";
import {
  AIProviderError,
} from "../app/api/analyze/providers/ai-provider.ts";
import {
  GeminiModelObservationAIProvider,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-ai-provider.ts";
import {
  GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
  GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";
import {
  GEMINI_OBSERVATION_SYSTEM_INSTRUCTION,
} from "../app/api/analyze/providers/gemini/gemini-prompt.ts";
import {
  GeminiTransportError,
} from "../app/api/analyze/providers/gemini/gemini-transport.ts";

const FIXED_TIME = "2026-07-25T12:34:56.000Z";

function image(imageId, evidenceKey, referenceId) {
  return {
    imageId,
    evidenceKey,
    requirement: getImageRequirement(evidenceKey),
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId },
  };
}

function requestValue(images = [
  image("image-front", "boxFront", "private-user-asset"),
]) {
  return {
    analysisId: "analysis-v3",
    specimenId: null,
    product: {
      productId: "product-1",
      nendoroidNumber: "2069",
      name: "Nendoroid Hitori Gotoh",
      localizedNames: {},
      characterName: "Hitori Gotoh",
      seriesName: null,
      manufacturer: "Good Smile Company",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: "https://private.example/source",
        imageRole: "boxFront",
        edition: null,
        asset: {
          type: "internalReference",
          referenceId: "private-official-asset",
        },
        observations: [],
      }],
      reviewedCases: [{
        caseId: "case-1",
        productId: "product-1",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [{
          assetId: "case-asset-1",
          imageRole: "boxFront",
          objectRole: "counterfeit",
          asset: {
            type: "internalReference",
            referenceId: "private-case-asset",
          },
        }],
      }],
    },
    contractVersion: "contract-v3",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

function request(images) {
  const result = validateAIAnalysisRequest(requestValue(images));
  assert.equal(result.success, true);
  return result.data;
}

function fiveImageRequest() {
  const images = [
    image("image-front", "boxFront", "synthetic-front"),
    image("image-back", "boxBack", "synthetic-back"),
    image("image-barcode", "barcode", "synthetic-barcode"),
    image("image-base", "baseMark", "synthetic-base"),
    image("image-face", "facePaint", "synthetic-face"),
  ];
  const value = requestValue(images);
  value.references = {
    officialProductReferences: [],
    reviewedCases: [],
  };
  const result = validateAIAnalysisRequest(value);
  assert.equal(result.success, true);
  return result.data;
}

function rawObservation(imageId, evidenceKey, overrides = {}) {
  return {
    imageId,
    evidenceKey,
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: "Nendoroid Hitori Gotoh",
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    textReadings: [],
    signals: [],
    ...overrides,
  };
}

function payload(analysisRequest = request(), overrides = {}) {
  return {
    observations: analysisRequest.images.map(({ imageId, evidenceKey }) =>
      rawObservation(imageId, evidenceKey)
    ),
    referenceMatches: [],
    ...overrides,
  };
}

function geminiResponse(rawPayload) {
  return {
    candidates: [{
      finishReason: "STOP",
      content: { parts: [{ text: JSON.stringify(rawPayload) }] },
    }],
  };
}

class MemoryResolver {
  constructor(values = new Map()) {
    this.values = values;
    this.calls = [];
  }

  async resolve(asset) {
    this.calls.push(asset.referenceId);
    const value = this.values.get(asset.referenceId);
    if (value instanceof Error) throw value;
    if (!value) {
      throw new AssetResolutionError("not_found", "SECRET RESOLVER DETAIL");
    }
    return value;
  }
}

class FakeTransport {
  constructor(result) {
    this.result = result;
    this.calls = [];
  }

  async generate(input) {
    this.calls.push(input);
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

function dependencies(
  analysisRequest,
  transportResult = geminiResponse(payload(analysisRequest)),
  overrides = {},
) {
  const resolver = overrides.resolver ?? new MemoryResolver(new Map([
    ["private-user-asset", {
      mimeType: "image/jpeg",
      bytes: new Uint8Array([1, 2, 3]),
    }],
    ["private-official-asset", {
      mimeType: "image/png",
      bytes: new Uint8Array([4]),
    }],
    ["private-case-asset", {
      mimeType: "image/webp",
      bytes: new Uint8Array([5, 6]),
    }],
  ]));
  const transport = overrides.transport ?? new FakeTransport(transportResult);
  let clockCalls = 0;
  const provider = new GeminiModelObservationAIProvider({
    resolver,
    transport,
    model: "gemini-v3-test",
    modelVersion: "model-version-1",
    knowledgeVersion: "knowledge-version-1",
    clock: overrides.clock ?? (() => {
      clockCalls += 1;
      return FIXED_TIME;
    }),
    timeoutMs: 12_345,
  });
  return {
    resolver,
    transport,
    provider,
    clockCalls: () => clockCalls,
  };
}

test("v3 Provider implements analyze and returns a validated complete DTO", async () => {
  const input = request();
  const { provider } = dependencies(input);
  assert.equal(typeof provider.analyze, "function");
  const response = await provider.analyze(input);
  assert.equal(validateAIObservationResponse(response, input).success, true);
  assert.equal(response.analysisId, input.analysisId);
  assert.equal(response.observations.length, 1);
  assert.equal("recoverableIssues" in response, false);
});

test("request uses Prompt-3 context, Schema v3, and never legacy contracts", async () => {
  const input = request();
  const { provider, transport } = dependencies(input);
  await provider.analyze(input);
  const generated = transport.calls[0];
  assert.equal(
    generated.systemInstruction,
    GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION,
  );
  assert.notEqual(
    generated.systemInstruction,
    GEMINI_OBSERVATION_SYSTEM_INSTRUCTION,
  );
  assert.match(generated.userContent[0].text, /^\[ANALYSIS_CONTEXT\]\n/);
  const observation = generated.generationConfig.responseJsonSchema
    .properties.observations.items.properties;
  assert.deepEqual(Object.keys(observation).sort(), [
    "evidenceKey",
    "identity",
    "imageId",
    "quality",
    "signals",
    "textIntegrity",
    "textReadings",
  ]);
  assert.equal("status" in observation, false);
  assert.equal("narrative" in observation, false);
});

test("five synthetic images reach fake transport and complete the raw-v1 pipeline offline", async () => {
  const input = fiveImageRequest();
  const before = structuredClone(input);
  const values = new Map(input.images.map((item, index) => [
    item.asset.referenceId,
    {
      mimeType: "image/jpeg",
      bytes: new Uint8Array([index + 1, index + 2, index + 3]),
    },
  ]));
  const resolver = new MemoryResolver(values);
  const transport = new FakeTransport(geminiResponse(payload(input)));
  const { provider } = dependencies(input, transport.result, {
    resolver,
    transport,
  });

  const response = await provider.analyze(input);

  assert.deepEqual(
    resolver.calls,
    input.images.map(({ asset }) => asset.referenceId),
  );
  assert.equal(transport.calls.length, 1);
  const generated = transport.calls[0];
  assert.match(generated.userContent[0].text, /^\[ANALYSIS_CONTEXT\]\n/);
  assert.equal(generated.userContent.length, 11);
  assert.deepEqual(
    generated.userContent
      .filter((part) => "inlineData" in part)
      .map(({ inlineData }) => inlineData.mimeType),
    Array(5).fill("image/jpeg"),
  );
  assert.equal(
    generated.userContent
      .filter((part) => "inlineData" in part)
      .every(({ inlineData }) => inlineData.data.length > 0),
    true,
  );
  const schema = generated.generationConfig.responseJsonSchema;
  assert.equal("oneOf" in schema.properties.observations.items, false);
  assert.deepEqual(
    schema.properties.observations.items.properties.imageId.enum,
    input.images.map(({ imageId }) => imageId),
  );
  assert.equal(response.observations.length, 5);
  assert.equal(validateAIObservationResponse(response, input).success, true);
  assert.deepEqual(input, before);
  const serialized = JSON.stringify({ generated, response });
  for (const forbidden of [
    "GEMINI_API_KEY",
    "/Users/",
    "filePath",
    "private-user-asset",
  ]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test("all image parts resolve in deterministic safe marker order", async () => {
  const input = request();
  const { provider, transport, resolver } = dependencies(input);
  await provider.analyze(input);
  assert.deepEqual(resolver.calls, [
    "private-user-asset",
    "private-official-asset",
    "private-case-asset",
  ]);
  const parts = transport.calls[0].userContent;
  assert.equal(parts.length, 7);
  assert.match(parts[1].text, /^\[USER_IMAGE\]\nimageId=image-front\nevidenceKey=boxFront$/);
  assert.deepEqual(parts[2].inlineData, {
    mimeType: "image/jpeg",
    data: "AQID",
  });
  assert.match(parts[3].text, /^\[OFFICIAL_REFERENCE_IMAGE\]/);
  assert.deepEqual(parts[4].inlineData, {
    mimeType: "image/png",
    data: "BA==",
  });
  assert.match(parts[5].text, /^\[REVIEWED_CASE_IMAGE\]/);
  assert.deepEqual(parts[6].inlineData, {
    mimeType: "image/webp",
    data: "BQY=",
  });
});

test("context and markers exclude labels, grades, roles, storage IDs, and URLs", async () => {
  const input = request();
  const { provider, transport } = dependencies(input);
  await provider.analyze(input);
  const text = transport.calls[0].userContent
    .flatMap((part) => typeof part.text === "string" ? [part.text] : [])
    .join("\n");
  for (const forbidden of [
    "counterfeit",
    "official_confirmed",
    "objectRole",
    "evidenceStrength",
    "private-user-asset",
    "private-official-asset",
    "private-case-asset",
    "https://private.example",
  ]) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
});

test("raw metadata mismatch becomes a server-derived clear concern", async () => {
  const input = request();
  const raw = payload(input);
  raw.observations[0].textReadings = [{
    kind: "product_number",
    value: "2068",
    completeness: "complete",
    region: null,
  }];
  const { provider } = dependencies(input, geminiResponse(raw));
  const response = await provider.analyze(input);
  assert.equal(response.observations[0].status, "concern");
  assert.equal(response.observations[0].signals.some(({ signalCode, severity }) =>
    signalCode === "product_number_mismatch" && severity === "clear"
  ), true);
});

test("quality limitation becomes recapture and unclear", async () => {
  const input = request([
    image("image-figure", "figureFull", "private-user-asset"),
  ]);
  const raw = payload(input);
  raw.observations[0].quality = { readable: false, issues: ["blur"] };
  const { provider } = dependencies(input, geminiResponse(raw));
  const response = await provider.analyze(input);
  assert.equal(response.observations[0].status, "unclear");
  assert.equal(response.observations[0].quality.recaptureNeeded, true);
});

test("weak candidate does not force concern and recoverable candidates stay private", async () => {
  const input = request([
    image("image-face", "facePaint", "private-user-asset"),
  ]);
  const raw = payload(input);
  raw.observations[0].signals = [
    {
      signalCode: "paint_boundary_irregularity",
      severity: "weak",
      region: null,
      observedValue: "Visible boundary variation",
      expectedValue: "remove this",
      referenceIds: [],
    },
    {
      signalCode: "unknown_signal",
      severity: "weak",
      region: null,
      observedValue: "remove this candidate",
      expectedValue: null,
      referenceIds: [],
    },
  ];
  const { provider } = dependencies(input, geminiResponse(raw));
  const response = await provider.analyze(input);
  assert.equal(response.observations[0].status, "match");
  assert.deepEqual(
    response.observations[0].signals.map(({ signalCode }) => signalCode),
    ["paint_boundary_irregularity"],
  );
  assert.equal(response.observations[0].signals[0].expectedValue, null);
  assert.equal("recoverableIssues" in response, false);
});

test("direct model candidate builds a safe reference match", async () => {
  const input = request();
  const raw = payload(input);
  raw.observations[0].signals = [{
    signalCode: "unexpected_visible_text",
    severity: "weak",
    region: null,
    observedValue: "Visible text variation",
    expectedValue: null,
    referenceIds: ["case-1"],
  }];
  raw.referenceMatches = [{
    caseId: "case-1",
    similarity: "medium",
    imageIds: ["image-front"],
    signalCodes: ["unexpected_visible_text"],
  }];
  const { provider } = dependencies(input, geminiResponse(raw));
  const response = await provider.analyze(input);
  assert.equal(response.referenceMatches.length, 1);
  assert.equal(response.referenceMatches[0].caseId, "case-1");
  assert.equal(typeof response.referenceMatches[0].reason, "string");
});

test("model execution uses Prompt-3 and calls clock exactly once after parsing", async () => {
  const input = request();
  const { provider, clockCalls } = dependencies(input);
  const response = await provider.analyze(input);
  assert.equal(clockCalls(), 1);
  assert.deepEqual(response.modelExecution, {
    provider: "google",
    modelName: "gemini-v3-test",
    modelVersion: "model-version-1",
    promptVersion: GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
    knowledgeVersion: "knowledge-version-1",
    completedAt: FIXED_TIME,
  });
});

test("parser, payload, and response failures preserve diagnostic stages", async () => {
  const input = request();
  const cases = [
    [
      { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "not json" }] } }] },
      "response_parsing",
      undefined,
    ],
    [
      geminiResponse({ observations: [], referenceMatches: [] }),
      "payload_validation",
      undefined,
    ],
  ];
  for (const [transportResult, stage] of cases) {
    const { provider } = dependencies(input, transportResult);
    await assert.rejects(provider.analyze(input), (error) => {
      assert.equal(error.code, "invalid_response");
      assert.equal(error.diagnostic.stage, stage);
      return true;
    });
  }

  const { provider } = dependencies(input, geminiResponse(payload(input)), {
    clock: () => "invalid-time",
  });
  await assert.rejects(provider.analyze(input), (error) => {
    assert.equal(error.code, "invalid_response");
    assert.equal(error.diagnostic.stage, "response_validation");
    return true;
  });
});

test("transport errors retain existing safe Provider mappings", async () => {
  const input = request();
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
    const transportError = new GeminiTransportError(
      transportCode,
      "SECRET TRANSPORT BODY",
    );
    const { provider } = dependencies(input, transportError);
    await assert.rejects(provider.analyze(input), (error) => {
      assert.equal(error.code, providerCode);
      assert.equal(error.message.includes("SECRET"), false);
      if (transportCode === "invalid_response") {
        assert.equal(error.diagnostic.stage, "response_parsing");
      }
      if (transportCode === "invalid_request") {
        assert.deepEqual(error.diagnostic, {
          stage: "request_submission",
          issues: [{
            path: "$",
            code: "upstream_request_rejected",
          }],
        });
        const serialized = JSON.stringify(error);
        assert.equal(serialized.includes("SECRET"), false);
        assert.equal(serialized.includes("responseJsonSchema"), false);
        assert.equal(serialized.includes("inlineData"), false);
      }
      return true;
    });
  }
});

test("asset failures and invalid bytes retain existing safe mappings", async () => {
  const input = request();
  const missingResolver = new MemoryResolver(new Map([
    ["private-user-asset", new AssetResolutionError(
      "not_found",
      "SECRET RESOLVER DETAIL",
    )],
  ]));
  const missing = dependencies(input, geminiResponse(payload(input)), {
    resolver: missingResolver,
  }).provider;
  await assert.rejects(missing.analyze(input), (error) => {
    assert.equal(error.code, "unavailable");
    assert.equal(error.message.includes("SECRET"), false);
    return true;
  });

  const invalidResolver = new MemoryResolver(new Map([
    ["private-user-asset", {
      mimeType: "image/jpeg",
      bytes: new Uint8Array(),
    }],
  ]));
  const invalid = dependencies(input, geminiResponse(payload(input)), {
    resolver: invalidResolver,
  }).provider;
  await assert.rejects(invalid.analyze(input), (error) => {
    assert.equal(error.code, "internal_error");
    return true;
  });
});

test("request stays immutable and fixed dependencies produce deterministic responses", async () => {
  const input = request();
  const before = structuredClone(input);
  const first = await dependencies(input).provider.analyze(input);
  const second = await dependencies(input).provider.analyze(input);
  assert.deepEqual(input, before);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
});

test("public response and serialized errors do not expose sensitive data", async () => {
  const input = request();
  const { provider } = dependencies(input);
  const response = await provider.analyze(input);
  const serialized = JSON.stringify(response);
  for (const forbidden of [
    "private-user-asset",
    "private-official-asset",
    "private-case-asset",
    "/Users/",
    "API_KEY",
    "AQID",
    "counterfeit",
    "official_confirmed",
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }

  const bad = dependencies(input, {
    candidates: [{
      finishReason: "STOP",
      content: { parts: [{ text: "SECRET RAW MODEL SENTENCE" }] },
    }],
  }).provider;
  await assert.rejects(bad.analyze(input), (error) => {
    const errorText = JSON.stringify(error);
    assert.equal(error.message.includes("SECRET RAW"), false);
    assert.equal(errorText.includes("SECRET RAW"), false);
    assert.equal(errorText.includes("cause"), false);
    assert.equal(errorText.includes("diagnostic"), false);
    return true;
  });
});

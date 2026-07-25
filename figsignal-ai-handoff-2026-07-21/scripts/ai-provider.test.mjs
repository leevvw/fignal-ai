import assert from "node:assert/strict";
import test from "node:test";

import {
  EVIDENCE_KEYS,
  getImageRequirement,
} from "../app/api/analyze/contracts/common.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import {
  containsForbiddenCertaintyClaim,
} from "../app/api/analyze/contracts/ai-observation-response.ts";
import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  AI_PROVIDER_DIAGNOSTIC_STAGE_VALUES,
  AI_PROVIDER_ERROR_CODE_VALUES,
  AIProviderError,
  createAIProviderDiagnostic,
  sanitizeValidationDiagnostics,
} from "../app/api/analyze/providers/ai-provider.ts";
import { FakeAIProvider } from "../app/api/analyze/providers/fake-ai-provider.ts";

const FIXED_COMPLETED_AT = "2026-07-22T18:30:00+09:00";

function image(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    requirement: getImageRequirement(evidenceKey),
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function requestValue(images = [image("image-box-front", "boxFront")]) {
  return {
    analysisId: "analysis-provider-1",
    specimenId: null,
    product: {
      productId: "nendoroid-803",
      nendoroidNumber: "803",
      name: "Nendoroid Conan Edogawa",
      localizedNames: {},
      characterName: "Conan Edogawa",
      seriesName: null,
      manufacturer: "Good Smile Company",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [],
      reviewedCases: [],
    },
    contractVersion: "provider-contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T18:00:00+09:00",
  };
}

function validatedRequest(images) {
  const result = validateAIAnalysisRequest(requestValue(images));
  assert.equal(result.success, true);
  return result.data;
}

test("FakeAIProvider creates a response that satisfies the provider contract", async () => {
  const request = validatedRequest();
  const provider = new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT });
  const response = await provider.analyze(request);

  assert.equal(response.analysisId, request.analysisId);
  assert.equal(response.contractVersion, request.contractVersion);
  assert.equal(response.observations.length, request.images.length);
  assert.deepEqual(response.referenceMatches, []);
  assert.equal(validateAIObservationResponse(response, request).success, true);
});

test("observations preserve request order, image ids, and evidence roles", async () => {
  const request = validatedRequest([
    image("image-front", "boxFront"),
    image("image-face", "facePaint"),
    image("image-accessories", "accessories"),
  ]);
  const response = await new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT }).analyze(request);

  assert.deepEqual(
    response.observations.map(({ imageId, evidenceKey }) => ({ imageId, evidenceKey })),
    request.images.map(({ imageId, evidenceKey }) => ({ imageId, evidenceKey })),
  );
});

test("text integrity follows each evidence role", async () => {
  const request = validatedRequest(EVIDENCE_KEYS.map((key) => image(`image-${key}`, key)));
  const response = await new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT }).analyze(request);
  const byRole = new Map(response.observations.map((item) => [item.evidenceKey, item.textIntegrity]));

  for (const key of ["boxFront", "boxBack", "barcode", "baseMark", "purchaseProof"]) {
    assert.equal(byRole.get(key), "coherent");
  }
  for (const key of ["facePaint", "figureFull", "accessories"]) {
    assert.equal(byRole.get(key), "not_applicable");
  }
  assert.equal(validateAIObservationResponse(response, request).success, true);
});

test("default observations contain no signals, matches, or certainty claims", async () => {
  const request = validatedRequest();
  const response = await new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT }).analyze(request);

  assert.deepEqual(response.referenceMatches, []);
  for (const observation of response.observations) {
    assert.deepEqual(observation.signals, []);
    assert.equal(observation.status, "match");
    assert.equal(observation.identityCheck.status, "unclear");
    for (const value of [
      observation.narrative.title,
      observation.narrative.visibleEvidence,
      observation.narrative.reason,
    ]) {
      assert.equal(containsForbiddenCertaintyClaim(value), false);
    }
  }
});

test("injected completedAt and fake model metadata are preserved", async () => {
  const request = validatedRequest();
  const response = await new FakeAIProvider({
    completedAt: FIXED_COMPLETED_AT,
    modelName: "fake-model-for-test",
    modelVersion: null,
  }).analyze(request);

  assert.deepEqual(response.modelExecution, {
    provider: "fake",
    modelName: "fake-model-for-test",
    modelVersion: null,
    promptVersion: null,
    knowledgeVersion: null,
    completedAt: FIXED_COMPLETED_AT,
  });
});

test("clock supplies completedAt when no fixed value is provided", async () => {
  const request = validatedRequest();
  const response = await new FakeAIProvider({ clock: () => FIXED_COMPLETED_AT }).analyze(request);
  assert.equal(response.modelExecution.completedAt, FIXED_COMPLETED_AT);
});

test("invalid injected completedAt is rejected by the response validator", async () => {
  const request = validatedRequest();
  const response = await new FakeAIProvider({ completedAt: "not-a-datetime" }).analyze(request);
  const result = validateAIObservationResponse(response, request);

  assert.equal(result.success, false);
  assert.ok(result.issues.some((item) =>
    item.path === "$.modelExecution.completedAt" && item.code === "invalid_datetime"
  ));
});

test("requests with missing required roles and no optional images are supported", async () => {
  const request = validatedRequest([image("image-box-front", "boxFront")]);
  const response = await new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT }).analyze(request);

  assert.equal(response.observations.length, 1);
  assert.equal(validateAIObservationResponse(response, request).success, true);
});

test("all eight distinct evidence roles are supported without network access", async () => {
  const request = validatedRequest(EVIDENCE_KEYS.map((key) => image(`image-${key}`, key)));
  const response = await new FakeAIProvider({ completedAt: FIXED_COMPLETED_AT }).analyze(request);

  assert.equal(response.observations.length, EVIDENCE_KEYS.length);
  assert.equal(validateAIObservationResponse(response, request).success, true);
});

test("provider error codes have one runtime source and AIProviderError preserves safe fields", () => {
  assert.deepEqual(AI_PROVIDER_ERROR_CODE_VALUES, [
    "not_configured",
    "authentication_failed",
    "rate_limited",
    "timeout",
    "unavailable",
    "invalid_response",
    "internal_error",
  ]);

  const secretCause = {
    sensitiveCredential: "test-only-sensitive-value",
    rawResponse: "test-only-raw-payload",
  };
  const error = new AIProviderError(
    "invalid_response",
    "Provider returned an invalid response.",
    { cause: secretCause },
  );

  assert.equal(error.name, "AIProviderError");
  assert.equal(error.code, "invalid_response");
  assert.equal(error.cause, secretCause);
  assert.equal(error.message, "Provider returned an invalid response.");
  assert.equal(error.message.includes(secretCause.sensitiveCredential), false);
  assert.equal(error.message.includes(secretCause.rawResponse), false);
  assert.equal(Object.keys(error).includes("cause"), false);
});

test("provider diagnostics sanitize paths and codes, deduplicate, and cap issue count", () => {
  assert.deepEqual(AI_PROVIDER_DIAGNOSTIC_STAGE_VALUES, [
    "request_submission",
    "response_parsing",
    "payload_validation",
    "response_validation",
  ]);

  const issues = [
    {
      path: "$.observations[0].narrative.reason",
      code: "forbidden_claim",
      message: "test-only-validation-message",
      actualValue: "test-only-model-value",
    },
    {
      path: "$.observations[0].narrative.reason",
      code: "forbidden_claim",
    },
    {
      path: "$.observations[0].secret-value-from-model",
      code: "unknown_field",
    },
    {
      path: "$.observations[0].narrative.title",
      code: "INVALID-CODE<script>",
    },
    {
      path: "$.observations[0].narrative.title",
      code: `a${"x".repeat(100)}`,
    },
    ...Array.from({ length: 30 }, (_, index) => ({
      path: `$.observations[${index}].signals[0].expectedValue`,
      code: `test_code_${index}`,
    })),
  ];
  const sanitized = sanitizeValidationDiagnostics(issues);

  assert.equal(sanitized.length, 20);
  assert.deepEqual(sanitized[0], {
    path: "$.observations[0].narrative.reason",
    code: "forbidden_claim",
  });
  assert.deepEqual(sanitized[1], {
    path: "$.observations[0]",
    code: "unknown_field",
  });
  assert.equal(JSON.stringify(sanitized).includes("test-only-validation-message"), false);
  assert.equal(JSON.stringify(sanitized).includes("test-only-model-value"), false);
  assert.equal(JSON.stringify(sanitized).includes("secret-value-from-model"), false);
  assert.equal(JSON.stringify(sanitized).includes("INVALID-CODE"), false);

  assert.deepEqual(sanitizeValidationDiagnostics([{
    path: `$${".observations".repeat(300)}`,
    code: "unknown_field",
  }]), [{
    path: "$",
    code: "unknown_field",
  }]);
});

test("diagnostic and cause stay non-enumerable while explicit access returns sanitized data", () => {
  const secretCause = {
    apiKey: "test-only-secret-api-key",
    base64: "test-only-base64-data",
  };
  const error = new AIProviderError(
    "invalid_response",
    "Provider returned an invalid response.",
    {
      cause: secretCause,
      diagnostic: createAIProviderDiagnostic("payload_validation", [{
        path: "$.observations[0].narrative.title",
        code: "forbidden_claim",
        message: "must-not-survive",
      }]),
    },
  );

  assert.deepEqual(error.diagnostic, {
    stage: "payload_validation",
    issues: [{
      path: "$.observations[0].narrative.title",
      code: "forbidden_claim",
    }],
  });
  assert.equal(error.cause, secretCause);
  assert.equal(Object.keys(error).includes("diagnostic"), false);
  assert.equal(Object.keys(error).includes("cause"), false);
  const serialized = JSON.stringify(error);
  assert.equal(serialized.includes("payload_validation"), false);
  assert.equal(serialized.includes(secretCause.apiKey), false);
  assert.equal(serialized.includes(secretCause.base64), false);
});

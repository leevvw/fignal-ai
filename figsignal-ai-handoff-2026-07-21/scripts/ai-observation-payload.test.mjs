import assert from "node:assert/strict";
import test from "node:test";

import { getImageRequirement } from "../app/api/analyze/contracts/common.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIObservationResponse } from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import { validateAIObservationPayload } from "../app/api/analyze/providers/ai-observation-payload-validator.ts";

function image(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    requirement: getImageRequirement(evidenceKey),
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function requestValue(images = [image("image-1", "boxFront")]) {
  return {
    analysisId: "analysis-payload-1",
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
      officialProductReferences: [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: null,
        imageRole: "productOverview",
        edition: null,
        asset: null,
        observations: [],
      }],
      reviewedCases: [{
        caseId: "case-1",
        productId: "nendoroid-803",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [],
      }],
    },
    contractVersion: "payload-contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T19:00:00+09:00",
  };
}

function request(images) {
  const result = validateAIAnalysisRequest(requestValue(images));
  assert.equal(result.success, true);
  return result.data;
}

function observation(imageId = "image-1", evidenceKey = "boxFront", overrides = {}) {
  return {
    imageId,
    evidenceKey,
    status: "match",
    quality: { readable: true, issues: ["none"], recaptureNeeded: false },
    identityCheck: {
      status: "unclear",
      observedProductNumber: null,
      observedProductName: null,
      reason: "Product identity is not asserted by this payload fixture.",
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    signals: [],
    narrative: {
      title: "Visible inspection",
      visibleEvidence: "The requested region is visible.",
      reason: "No clear risk signal is present in this fixture.",
      userAction: null,
    },
    ...overrides,
  };
}

function payload(observations = [observation()]) {
  return { observations, referenceMatches: [] };
}

function issue(result, path, code) {
  assert.equal(result.success, false);
  assert.ok(result.issues.some((item) => item.path === path && item.code === code), `${path} should have ${code}`);
}

test("minimal observation payload succeeds and returns normalized data", () => {
  const analysisRequest = request();
  const value = payload([observation(" image-1 ", "boxFront", {
    narrative: {
      title: "  Visible inspection  ",
      visibleEvidence: "  The requested region is visible.  ",
      reason: "  No clear risk signal is present in this fixture.  ",
      userAction: null,
    },
  })]);
  const result = validateAIObservationPayload(value, analysisRequest);

  assert.equal(result.success, true);
  assert.equal(result.data.observations[0].imageId, "image-1");
  assert.equal(result.data.observations[0].narrative.title, "Visible inspection");
  assert.deepEqual(Object.keys(result.data).sort(), ["observations", "referenceMatches"]);
});

test("server-generated response fields are rejected in raw model payload", () => {
  const analysisRequest = request();
  for (const field of ["analysisId", "contractVersion", "modelExecution"]) {
    issue(
      validateAIObservationPayload({ ...payload(), [field]: "model-controlled" }, analysisRequest),
      `$.${field}`,
      "unknown_field",
    );
  }
});

test("verdict, confidence, and summary are rejected in raw model payload", () => {
  const analysisRequest = request();
  for (const field of ["verdict", "confidence", "summary"]) {
    issue(
      validateAIObservationPayload({ ...payload(), [field]: "not-allowed" }, analysisRequest),
      `$.${field}`,
      "unknown_field",
    );
  }
});

test("observations keep a one-to-one relationship with request images", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);

  issue(
    validateAIObservationPayload(payload([observation("unknown", "boxFront")]), analysisRequest),
    "$.observations[0].imageId",
    "unknown_image_id",
  );
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront")]), analysisRequest),
    "$.observations",
    "missing_observation",
  );
  issue(
    validateAIObservationPayload(payload([
      observation("image-1", "boxFront"),
      observation("image-1", "boxFront"),
    ]), analysisRequest),
    "$.observations[1].imageId",
    "duplicate",
  );
});

test("observation order may differ while evidence keys must match", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);
  const reordered = validateAIObservationPayload(payload([
    observation("image-2", "facePaint"),
    observation("image-1", "boxFront"),
  ]), analysisRequest);
  assert.equal(reordered.success, true);

  issue(
    validateAIObservationPayload(payload([
      observation("image-1", "facePaint"),
      observation("image-2", "facePaint"),
    ]), analysisRequest),
    "$.observations[0].evidenceKey",
    "evidence_key_mismatch",
  );
});

test("status and quality invariants are shared with the complete response validator", () => {
  const analysisRequest = request();
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront", {
      quality: { readable: false, issues: ["none"], recaptureNeeded: false },
    })]), analysisRequest),
    "$.observations[0].quality.readable",
    "match_requires_readable",
  );
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront", {
      status: "concern",
    })]), analysisRequest),
    "$.observations[0].status",
    "concern_basis_required",
  );
});

test("identity and text integrity invariants are shared", () => {
  const boxRequest = request();
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront", {
      identityCheck: {
        status: "mismatch",
        observedProductNumber: "999",
        observedProductName: null,
        reason: "Observed number differs.",
      },
    })]), boxRequest),
    "$.observations[0].status",
    "identity_mismatch_requires_concern",
  );

  const faceRequest = request([image("image-face", "facePaint")]);
  issue(
    validateAIObservationPayload(payload([observation("image-face", "facePaint", {
      textIntegrity: "coherent",
    })]), faceRequest),
    "$.observations[0].textIntegrity",
    "text_integrity_not_applicable",
  );
});

test("signal reference IDs must exist in the request", () => {
  const analysisRequest = request();
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront", {
      signals: [{
        signalCode: "test-signal",
        severity: "weak",
        region: null,
        observedValue: null,
        expectedValue: null,
        referenceIds: ["invented-reference"],
        modelScore: null,
      }],
    })]), analysisRequest),
    "$.observations[0].signals[0].referenceIds[0]",
    "unknown_reference_id",
  );
});

function linkedPayload(referenceIds = ["case-1"]) {
  return {
    observations: [observation("image-1", "boxFront", {
      status: "concern",
      signals: [{
        signalCode: "case-feature",
        severity: "clear",
        region: null,
        observedValue: "observed",
        expectedValue: "expected",
        referenceIds,
        modelScore: null,
      }],
    })],
    referenceMatches: [{
      caseId: "case-1",
      similarity: "high",
      imageIds: ["image-1"],
      signalCodes: ["case-feature"],
      reason: "The same concrete feature is present.",
    }],
  };
}

test("reference matches preserve the case-image-signal three-way link", () => {
  const analysisRequest = request();
  assert.equal(validateAIObservationPayload(linkedPayload(), analysisRequest).success, true);
  issue(
    validateAIObservationPayload(linkedPayload(["official-1"]), analysisRequest),
    "$.referenceMatches[0].signalCodes[0]",
    "case_signal_not_linked",
  );

  const unknownCase = linkedPayload();
  unknownCase.referenceMatches[0].caseId = "unknown-case";
  issue(
    validateAIObservationPayload(unknownCase, analysisRequest),
    "$.referenceMatches[0].caseId",
    "unknown_case_id",
  );
});

test("narrative certainty claims remain prohibited", () => {
  const analysisRequest = request();
  issue(
    validateAIObservationPayload(payload([observation("image-1", "boxFront", {
      narrative: {
        title: "100% 정품입니다",
        visibleEvidence: "The requested region is visible.",
        reason: "A prohibited certainty claim is used for testing.",
        userAction: null,
      },
    })]), analysisRequest),
    "$.observations[0].narrative.title",
    "forbidden_claim",
  );
});

test("duplicate issue paths preserve original indexes after an invalid item", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);
  issue(
    validateAIObservationPayload(payload([
      {},
      observation("image-1", "boxFront"),
      observation("image-1", "boxFront"),
    ]), analysisRequest),
    "$.observations[2].imageId",
    "duplicate",
  );
});

test("validated payload can be assembled with server metadata into a complete response", () => {
  const analysisRequest = request();
  const payloadResult = validateAIObservationPayload(linkedPayload(), analysisRequest);
  assert.equal(payloadResult.success, true);

  const response = {
    analysisId: analysisRequest.analysisId,
    ...payloadResult.data,
    modelExecution: {
      provider: "gemini-test-adapter",
      modelName: "model-test",
      modelVersion: null,
      promptVersion: null,
      knowledgeVersion: null,
      completedAt: "2026-07-22T19:30:00+09:00",
    },
    contractVersion: analysisRequest.contractVersion,
  };
  assert.equal(validateAIObservationResponse(response, analysisRequest).success, true);
});

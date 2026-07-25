import assert from "node:assert/strict";
import test from "node:test";

import { getImageRequirement } from "../app/api/analyze/contracts/common.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIModelObservationStructuralPayload } from "../app/api/analyze/providers/ai-model-observation-structural-validator.ts";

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
    analysisId: "analysis-structural-1",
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
    contractVersion: "structural-contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-24T12:00:00+09:00",
  };
}

function request(images) {
  const result = validateAIAnalysisRequest(requestValue(images));
  assert.equal(result.success, true);
  return result.data;
}

function observation(imageId = "image-1", evidenceKey = "boxFront") {
  return {
    imageId,
    evidenceKey,
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: null,
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    textReadings: [],
    signals: [],
  };
}

function payload(observations = [observation()], referenceMatches = []) {
  return { observations, referenceMatches };
}

function clone(value) {
  return structuredClone(value);
}

function issue(result, path, code) {
  assert.equal(result.success, false);
  assert.ok(
    result.fatalIssues.some((candidate) =>
      candidate.path === path && candidate.code === code
    ),
    `Expected ${path} to include ${code}: ${JSON.stringify(result)}`,
  );
}

test("minimal structural payload succeeds and returns newly normalized objects", () => {
  const analysisRequest = request();
  const input = payload([{
    ...observation(" image-1 "),
    identity: {
      observedProductNumber: "  803  ",
      observedProductName: "  Conan Edogawa  ",
    },
  }]);
  const result = validateAIModelObservationStructuralPayload(input, analysisRequest);

  assert.equal(result.success, true);
  assert.notEqual(result.data, input);
  assert.notEqual(result.data.observations[0], input.observations[0]);
  assert.equal(result.data.observations[0].imageId, "image-1");
  assert.equal(result.data.observations[0].identity.observedProductNumber, "803");
  assert.equal(result.data.observations[0].identity.observedProductName, "Conan Edogawa");
});

test("observation order may differ while image relationships remain valid", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);
  const result = validateAIModelObservationStructuralPayload(payload([
    observation("image-2", "facePaint"),
    observation("image-1", "boxFront"),
  ]), analysisRequest);
  assert.equal(result.success, true);
  assert.deepEqual(
    result.data.observations.map(({ imageId }) => imageId),
    ["image-2", "image-1"],
  );
});

test("recoverable signal, reading, identity, and expected values are preserved", () => {
  const analysisRequest = request();
  const longValue = "x".repeat(500);
  const value = observation();
  value.identity.observedProductNumber = longValue;
  value.identity.observedProductName = longValue;
  value.textReadings = [{
    kind: "future_unregistered_kind",
    value: longValue,
    completeness: "partial",
    region: null,
  }];
  value.signals = [
    {
      signalCode: "future_unregistered_signal",
      severity: "clear",
      region: null,
      observedValue: longValue,
      expectedValue: "ungrounded expected value",
      referenceIds: [],
    },
    {
      signalCode: "jan_mismatch",
      severity: "clear",
      region: null,
      observedValue: "123",
      expectedValue: "456",
      referenceIds: [],
    },
  ];
  const result = validateAIModelObservationStructuralPayload(payload([value]), analysisRequest);

  assert.equal(result.success, true);
  assert.equal(result.data.observations[0].identity.observedProductNumber, longValue);
  assert.equal(result.data.observations[0].textReadings[0].kind, "future_unregistered_kind");
  assert.equal(result.data.observations[0].textReadings[0].value, longValue);
  assert.equal(result.data.observations[0].signals[0].signalCode, "future_unregistered_signal");
  assert.equal(result.data.observations[0].signals[0].expectedValue, "ungrounded expected value");
  assert.equal(result.data.observations[0].signals[1].signalCode, "jan_mismatch");
});

test("strict objects reject legacy and unknown fields without exposing model field names", () => {
  const analysisRequest = request();
  const cases = [
    ["topSecretModelText", "$"],
    ["status", "$.observations[0].status"],
    ["narrative", "$.observations[0].narrative"],
    ["identity.status", "$.observations[0].identity.status"],
    ["identity.reason", "$.observations[0].identity.reason"],
    ["quality.recaptureNeeded", "$.observations[0].quality.recaptureNeeded"],
    ["signals.modelScore", "$.observations[0].signals[0].modelScore"],
    ["referenceMatches.reason", "$.referenceMatches[0].reason"],
  ];

  for (const [target, expectedPath] of cases) {
    const value = payload();
    if (target === "topSecretModelText") value[target] = "SECRET_MODEL_VALUE";
    if (target === "status" || target === "narrative") {
      value.observations[0][target] = "SECRET_MODEL_VALUE";
    }
    if (target.startsWith("identity.")) {
      value.observations[0].identity[target.split(".")[1]] = "SECRET_MODEL_VALUE";
    }
    if (target === "quality.recaptureNeeded") {
      value.observations[0].quality.recaptureNeeded = true;
    }
    if (target === "signals.modelScore") {
      value.observations[0].signals = [{
        signalCode: "future_signal",
        severity: "weak",
        region: null,
        observedValue: null,
        expectedValue: null,
        referenceIds: [],
        modelScore: 0.9,
      }];
    }
    if (target === "referenceMatches.reason") {
      value.referenceMatches = [{
        caseId: "case-1",
        similarity: "low",
        imageIds: ["image-1"],
        signalCodes: ["future_signal"],
        reason: "SECRET_MODEL_VALUE",
      }];
    }
    const result = validateAIModelObservationStructuralPayload(value, analysisRequest);
    issue(result, expectedPath, "unknown_field");
    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes("topSecretModelText"), false);
    assert.equal(serialized.includes("SECRET_MODEL_VALUE"), false);
  }
});

test("basic object, array, boolean, nullable, and enum types are fatal", () => {
  const analysisRequest = request();
  const mutations = [
    [(value) => { value.observations = {}; }, "$.observations", "invalid_type"],
    [(value) => { value.referenceMatches = {}; }, "$.referenceMatches", "invalid_type"],
    [(value) => { value.observations[0].quality = []; }, "$.observations[0].quality", "invalid_type"],
    [(value) => { value.observations[0].quality.readable = "yes"; }, "$.observations[0].quality.readable", "invalid_type"],
    [(value) => { value.observations[0].identity.observedProductName = 123; }, "$.observations[0].identity.observedProductName", "invalid_type"],
    [(value) => { value.observations[0].textIntegrity = "invalid"; }, "$.observations[0].textIntegrity", "invalid_enum"],
  ];
  for (const [mutate, path, code] of mutations) {
    const value = payload();
    mutate(value);
    issue(validateAIModelObservationStructuralPayload(value, analysisRequest), path, code);
  }
});

test("missing required fields are fatal at their known safe paths", () => {
  const analysisRequest = request();
  const value = payload();
  delete value.observations[0].identity;
  issue(
    validateAIModelObservationStructuralPayload(value, analysisRequest),
    "$.observations[0].identity",
    "required",
  );

  const regionValue = payload();
  regionValue.observations[0].textReadings = [{
    kind: "future_kind",
    value: "value",
    completeness: "complete",
    region: { x: 0, y: 0, width: 1 },
  }];
  issue(
    validateAIModelObservationStructuralPayload(regionValue, analysisRequest),
    "$.observations[0].textReadings[0].region.height",
    "required",
  );
});

test("reading, signal, and reference match enums and arrays are structural", () => {
  const analysisRequest = request();
  const mutations = [
    [(value) => { value.observations[0].textReadings = {}; }, "$.observations[0].textReadings", "invalid_type"],
    [(value) => {
      value.observations[0].textReadings = [{
        kind: "anything", value: "x", completeness: "almost", region: null,
      }];
    }, "$.observations[0].textReadings[0].completeness", "invalid_enum"],
    [(value) => {
      value.observations[0].signals = [{
        signalCode: "anything", severity: "extreme", region: null,
        observedValue: null, expectedValue: null, referenceIds: [],
      }];
    }, "$.observations[0].signals[0].severity", "invalid_enum"],
    [(value) => {
      value.referenceMatches = [{
        caseId: "case-1", similarity: "exact",
        imageIds: ["image-1"], signalCodes: ["anything"],
      }];
    }, "$.referenceMatches[0].similarity", "invalid_enum"],
  ];
  for (const [mutate, path, code] of mutations) {
    const value = payload();
    mutate(value);
    issue(validateAIModelObservationStructuralPayload(value, analysisRequest), path, code);
  }
});

test("quality issues must be nonempty, unique, valid, and keep none exclusive", () => {
  const analysisRequest = request();
  const cases = [
    [[], "$.observations[0].quality.issues", "min_items"],
    [["blur", "blur"], "$.observations[0].quality.issues[1]", "duplicate"],
    [["none", "blur"], "$.observations[0].quality.issues", "none_must_be_exclusive"],
    [["future_issue"], "$.observations[0].quality.issues[0]", "invalid_enum"],
  ];
  for (const [issues, path, code] of cases) {
    const value = payload();
    value.observations[0].quality.issues = issues;
    issue(validateAIModelObservationStructuralPayload(value, analysisRequest), path, code);
  }
});

test("normalized regions reject non-finite, zero, range, boundary, and strict-field errors", () => {
  const analysisRequest = request();
  const cases = [
    [{ x: Number.NaN, y: 0, width: 1, height: 1 }, "$.observations[0].textReadings[0].region.x", "finite_number"],
    [{ x: 0, y: 0, width: 0, height: 1 }, "$.observations[0].textReadings[0].region.width", "out_of_range"],
    [{ x: -0.1, y: 0, width: 1, height: 1 }, "$.observations[0].textReadings[0].region.x", "out_of_range"],
    [{ x: 0.5, y: 0, width: 0.6, height: 1 }, "$.observations[0].textReadings[0].region.width", "region_out_of_bounds"],
    [{ x: 0, y: 0.5, width: 1, height: 0.6 }, "$.observations[0].textReadings[0].region.height", "region_out_of_bounds"],
    [{ x: 0, y: 0, width: 1, height: 1, secretCoordinate: 1 }, "$.observations[0].textReadings[0].region", "unknown_field"],
  ];
  for (const [region, path, code] of cases) {
    const value = payload();
    value.observations[0].textReadings = [{
      kind: "future_kind",
      value: "value",
      completeness: "complete",
      region,
    }];
    issue(validateAIModelObservationStructuralPayload(value, analysisRequest), path, code);
  }

  const infinity = payload();
  infinity.observations[0].signals = [{
    signalCode: "future_signal",
    severity: "weak",
    region: { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 1 },
    observedValue: null,
    expectedValue: null,
    referenceIds: [],
  }];
  issue(
    validateAIModelObservationStructuralPayload(infinity, analysisRequest),
    "$.observations[0].signals[0].region.width",
    "finite_number",
  );
});

test("image count, missing, duplicate, unknown, and evidence mismatches are fatal", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);
  issue(
    validateAIModelObservationStructuralPayload(
      payload([observation("image-1", "boxFront")]),
      analysisRequest,
    ),
    "$.observations",
    "observation_count_mismatch",
  );
  issue(
    validateAIModelObservationStructuralPayload(payload([
      observation("image-1", "boxFront"),
      observation("image-1", "boxFront"),
    ]), analysisRequest),
    "$.observations[1].imageId",
    "duplicate",
  );
  issue(
    validateAIModelObservationStructuralPayload(payload([
      observation("image-1", "boxFront"),
      observation("unknown", "facePaint"),
    ]), analysisRequest),
    "$.observations[1].imageId",
    "unknown_image_id",
  );
  issue(
    validateAIModelObservationStructuralPayload(payload([
      observation("image-1", "facePaint"),
      observation("image-2", "facePaint"),
    ]), analysisRequest),
    "$.observations[0].evidenceKey",
    "evidence_key_mismatch",
  );
});

test("duplicate image paths retain original input indexes after an invalid item", () => {
  const analysisRequest = request([
    image("image-1", "boxFront"),
    image("image-2", "facePaint"),
  ]);
  const value = payload([
    { invalid: true },
    observation("image-1", "boxFront"),
    observation("image-1", "boxFront"),
  ]);
  const result = validateAIModelObservationStructuralPayload(value, analysisRequest);
  issue(result, "$.observations[2].imageId", "duplicate");
});

test("signal references accept request references and reject unknown ids", () => {
  const analysisRequest = request();
  const value = observation();
  value.signals = [{
    signalCode: "future_signal",
    severity: "weak",
    region: null,
    observedValue: null,
    expectedValue: null,
    referenceIds: ["official-1", "case-1"],
  }];
  assert.equal(
    validateAIModelObservationStructuralPayload(payload([value]), analysisRequest).success,
    true,
  );
  value.signals[0].referenceIds.push("unknown-reference");
  issue(
    validateAIModelObservationStructuralPayload(payload([value]), analysisRequest),
    "$.observations[0].signals[0].referenceIds[2]",
    "unknown_reference_id",
  );
});

test("reference matches validate ids and duplicates but defer signal linkage", () => {
  const analysisRequest = request();
  const structurallyValid = payload([observation()], [{
    caseId: "case-1",
    similarity: "low",
    imageIds: ["image-1"],
    signalCodes: ["not-present-in-observation"],
  }]);
  assert.equal(
    validateAIModelObservationStructuralPayload(structurallyValid, analysisRequest).success,
    true,
  );

  const cases = [
    [[{ caseId: "official-1", similarity: "low", imageIds: ["image-1"], signalCodes: ["x"] }], "$.referenceMatches[0].caseId", "unknown_case_id"],
    [[{ caseId: "case-1", similarity: "low", imageIds: [], signalCodes: ["x"] }], "$.referenceMatches[0].imageIds", "min_items"],
    [[{ caseId: "case-1", similarity: "low", imageIds: ["image-1"], signalCodes: [] }], "$.referenceMatches[0].signalCodes", "min_items"],
    [[{ caseId: "case-1", similarity: "low", imageIds: ["image-1", "image-1"], signalCodes: ["x"] }], "$.referenceMatches[0].imageIds[1]", "duplicate"],
    [[{ caseId: "case-1", similarity: "low", imageIds: ["image-1"], signalCodes: ["x", "x"] }], "$.referenceMatches[0].signalCodes[1]", "duplicate"],
    [[{ caseId: "case-1", similarity: "low", imageIds: ["unknown"], signalCodes: ["x"] }], "$.referenceMatches[0].imageIds[0]", "unknown_image_id"],
    [[
      { caseId: "case-1", similarity: "low", imageIds: ["image-1"], signalCodes: ["x"] },
      { caseId: "case-1", similarity: "medium", imageIds: ["image-1"], signalCodes: ["y"] },
    ], "$.referenceMatches[1].caseId", "duplicate"],
  ];
  for (const [matches, path, code] of cases) {
    issue(
      validateAIModelObservationStructuralPayload(payload([observation()], matches), analysisRequest),
      path,
      code,
    );
  }
});

test("fatal diagnostics expose only sanitized path and code with a twenty issue cap", () => {
  const analysisRequest = request();
  const secret = "AIza_SECRET_SHOULD_NOT_APPEAR";
  const value = payload();
  value.observations[0].quality.issues = Array.from(
    { length: 30 },
    (_, index) => `${secret}_${index}`,
  );
  value.observations[0].hiddenModelNarrative = `${secret}: inlineData.data /private/photo.jpg`;

  const result = validateAIModelObservationStructuralPayload(value, analysisRequest);
  assert.equal(result.success, false);
  assert.equal(result.fatalIssues.length, 20);
  assert.ok(result.fatalIssues.every((candidate) =>
    Object.keys(candidate).sort().join(",") === "code,path"
  ));
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes("inlineData.data"), false);
  assert.equal(serialized.includes("/private/photo.jpg"), false);
  assert.equal(serialized.includes("hiddenModelNarrative"), false);
  assert.equal(serialized.includes("message"), false);
});

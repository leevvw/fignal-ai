import assert from "node:assert/strict";
import test from "node:test";

import {
  IDENTITY_CHECK_STATUS_VALUES,
  IMAGE_QUALITY_ISSUE_VALUES,
  OBSERVATION_STATUS_VALUES,
  SIGNAL_SEVERITY_VALUES,
  TEXT_INTEGRITY_VALUES,
  getImageRequirement,
} from "../app/api/analyze/contracts/common.ts";
import { REFERENCE_SIMILARITY_VALUES } from "../app/api/analyze/contracts/ai-observation-response.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIObservationPayload } from "../app/api/analyze/providers/ai-observation-payload-validator.ts";
import { buildGeminiObservationSchema } from "../app/api/analyze/providers/gemini/gemini-observation-schema.ts";

const UNSUPPORTED_SCHEMA_KEYWORDS = new Set(["minLength", "uniqueItems", "exclusiveMinimum"]);

function findUnsupportedSchemaKeywords(value, path = "$", found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findUnsupportedSchemaKeywords(item, `${path}[${index}]`, found));
    return found;
  }
  if (!value || typeof value !== "object") return found;
  for (const [key, child] of Object.entries(value)) {
    if (UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) found.push(`${path}.${key}`);
    findUnsupportedSchemaKeywords(child, `${path}.${key}`, found);
  }
  return found;
}

function image(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    requirement: getImageRequirement(evidenceKey),
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function request({ withReferences = true } = {}) {
  const value = {
    analysisId: "analysis-schema-1",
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
    images: [image("image-front", "boxFront"), image("image-face", "facePaint")],
    references: {
      officialProductReferences: withReferences ? [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: null,
        imageRole: "boxFront",
        edition: null,
        asset: null,
        observations: [],
      }] : [],
      reviewedCases: withReferences ? [{
        caseId: "case-1",
        productId: "product-1",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [],
      }] : [],
    },
    contractVersion: "schema-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T20:00:00+09:00",
  };
  const result = validateAIAnalysisRequest(value);
  assert.equal(result.success, true);
  return result.data;
}

function observation(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    status: "match",
    quality: { readable: true, issues: ["none"], recaptureNeeded: false },
    identityCheck: {
      status: "match",
      observedProductNumber: null,
      observedProductName: null,
      reason: "The visible product identity is consistent.",
    },
    textIntegrity: evidenceKey === "facePaint" ? "not_applicable" : "coherent",
    signals: [],
    narrative: {
      title: "Visible inspection",
      visibleEvidence: "The requested view is visible.",
      reason: "No clear anomaly is identified in this view.",
      userAction: null,
    },
  };
}

function validPayload() {
  const front = observation("image-front", "boxFront");
  front.signals = [{
    signalCode: "case-feature",
    severity: "info",
    region: { x: 0, y: 0, width: 0.5, height: 0.5 },
    observedValue: null,
    expectedValue: null,
    referenceIds: ["case-1"],
    modelScore: null,
  }];
  return {
    observations: [front, observation("image-face", "facePaint")],
    referenceMatches: [{
      caseId: "case-1",
      similarity: "low",
      imageIds: ["image-front"],
      signalCodes: ["case-feature"],
      reason: "The cited feature overlaps with the reviewed case.",
    }],
  };
}

function assertPayloadIssue(payload, path, code) {
  const result = validateAIObservationPayload(payload, request());
  assert.equal(result.success, false);
  assert.ok(result.issues.some((entry) => entry.path === path && entry.code === code));
}

test("schema top level contains only observation payload fields", () => {
  const schema = buildGeminiObservationSchema(request());
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties).sort(), ["observations", "referenceMatches"]);
  for (const forbidden of ["analysisId", "contractVersion", "modelExecution", "verdict", "confidence", "summary", "evidenceCompleteness"]) {
    assert.equal(Object.hasOwn(schema.properties, forbidden), false);
  }
});

test("schema limits each image ID to its corresponding evidence key", () => {
  const schema = buildGeminiObservationSchema(request());
  const variants = schema.properties.observations.items.oneOf;
  assert.equal(schema.properties.observations.minItems, 2);
  assert.equal(schema.properties.observations.maxItems, 2);
  assert.deepEqual(
    variants.map((variant) => ({
      imageId: variant.properties.imageId.enum[0],
      evidenceKey: variant.properties.evidenceKey.enum[0],
    })),
    [
      { imageId: "image-front", evidenceKey: "boxFront" },
      { imageId: "image-face", evidenceKey: "facePaint" },
    ],
  );
});

test("schema reuses common observation value registries", () => {
  const schema = buildGeminiObservationSchema(request());
  const observation = schema.properties.observations.items.oneOf[0].properties;
  assert.equal(observation.status.enum, OBSERVATION_STATUS_VALUES);
  assert.equal(observation.quality.properties.issues.items.enum, IMAGE_QUALITY_ISSUE_VALUES);
  assert.equal(observation.identityCheck.properties.status.enum, IDENTITY_CHECK_STATUS_VALUES);
  assert.equal(observation.textIntegrity.enum, TEXT_INTEGRITY_VALUES);
  assert.equal(observation.signals.items.properties.severity.enum, SIGNAL_SEVERITY_VALUES);
  assert.equal(schema.properties.referenceMatches.items.properties.similarity.enum, REFERENCE_SIMILARITY_VALUES);
});

test("schema dynamically limits signal references, case IDs, and image IDs", () => {
  const schema = buildGeminiObservationSchema(request());
  const observation = schema.properties.observations.items.oneOf[0].properties;
  assert.deepEqual(
    observation.signals.items.properties.referenceIds.items.enum,
    ["official-1", "case-1"],
  );
  const match = schema.properties.referenceMatches.items.properties;
  assert.deepEqual(match.caseId.enum, ["case-1"]);
  assert.deepEqual(match.imageIds.items.enum, ["image-front", "image-face"]);
});

test("schema forbids references and matches when request has none", () => {
  const schema = buildGeminiObservationSchema(request({ withReferences: false }));
  const observation = schema.properties.observations.items.oneOf[0].properties;
  assert.equal(observation.signals.items.properties.referenceIds.maxItems, 0);
  assert.equal(schema.properties.referenceMatches.maxItems, 0);
});

test("schema recursively excludes Gemini-unsupported keywords", () => {
  const schema = buildGeminiObservationSchema(request());
  assert.deepEqual(findUnsupportedSchemaKeywords(schema), []);
});

test("schema keeps supported structural, dynamic enum, and region bounds", () => {
  const schema = buildGeminiObservationSchema(request());
  const observations = schema.properties.observations;
  assert.equal(schema.additionalProperties, false);
  assert.equal(observations.minItems, 2);
  assert.equal(observations.maxItems, 2);
  assert.deepEqual(observations.items.oneOf[0].properties.imageId.enum, ["image-front"]);
  assert.deepEqual(observations.items.oneOf[0].properties.evidenceKey.enum, ["boxFront"]);

  const region = observations.items.oneOf[0].properties.signals.items.properties.region.anyOf[0];
  for (const key of ["x", "y", "width", "height"]) {
    assert.equal(region.properties[key].minimum, 0);
    assert.equal(region.properties[key].maximum, 1);
  }

  const withoutReferences = buildGeminiObservationSchema(request({ withReferences: false }));
  assert.equal(withoutReferences.properties.referenceMatches.maxItems, 0);
});

test("runtime validator retains semantic rules removed from Gemini schema", () => {
  const emptySignal = validPayload();
  emptySignal.observations[0].signals[0].signalCode = "";
  assertPayloadIssue(emptySignal, "$.observations[0].signals[0].signalCode", "non_empty_string");

  const duplicateQuality = validPayload();
  duplicateQuality.observations[0].quality.issues = ["blur", "blur"];
  assertPayloadIssue(duplicateQuality, "$.observations[0].quality.issues[1]", "duplicate");

  const duplicateReferences = validPayload();
  duplicateReferences.observations[0].signals[0].referenceIds = ["case-1", "case-1"];
  assertPayloadIssue(duplicateReferences, "$.observations[0].signals[0].referenceIds[1]", "duplicate");

  for (const dimension of ["width", "height"]) {
    const zeroDimension = validPayload();
    zeroDimension.observations[0].signals[0].region[dimension] = 0;
    assertPayloadIssue(zeroDimension, `$.observations[0].signals[0].region.${dimension}`, "invalid_coordinate");
  }

  const blankNarrative = validPayload();
  blankNarrative.observations[0].narrative.reason = "   ";
  assertPayloadIssue(blankNarrative, "$.observations[0].narrative.reason", "non_empty_string");

  const duplicateMatchImages = validPayload();
  duplicateMatchImages.referenceMatches[0].imageIds = ["image-front", "image-front"];
  assertPayloadIssue(duplicateMatchImages, "$.referenceMatches[0].imageIds[1]", "duplicate");

  const duplicateMatchSignals = validPayload();
  duplicateMatchSignals.referenceMatches[0].signalCodes = ["case-feature", "case-feature"];
  assertPayloadIssue(duplicateMatchSignals, "$.referenceMatches[0].signalCodes[1]", "duplicate");
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  IMAGE_QUALITY_ISSUE_VALUES,
  getImageRequirement,
} from "../app/api/analyze/contracts/common.ts";
import {
  REFERENCE_SIMILARITY_VALUES,
} from "../app/api/analyze/contracts/ai-observation-response.ts";
import {
  MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_DEFINITIONS,
  MODEL_TEXT_READING_DEFINITIONS,
  SERVER_DERIVED_SIGNAL_CODE_VALUES,
} from "../app/api/analyze/providers/ai-model-observation-registry.ts";
import {
  sanitizeAIModelObservationPayload,
} from "../app/api/analyze/providers/ai-model-observation-sanitizer.ts";
import {
  validateAIModelObservationStructuralPayload,
} from "../app/api/analyze/providers/ai-model-observation-structural-validator.ts";
import {
  buildGeminiModelObservationSchema,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-schema.ts";

const UNSUPPORTED_KEYWORDS = new Set([
  "minLength",
  "uniqueItems",
  "exclusiveMinimum",
]);
const SERVER_OWNED_FIELDS = new Set([
  "status",
  "recaptureNeeded",
  "identityCheck",
  "reason",
  "narrative",
  "modelScore",
  "modelExecution",
  "analysisId",
  "contractVersion",
  "verdict",
  "confidence",
  "probability",
  "summary",
  "visibleFacts",
]);

function walk(value, visit, path = "$") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, visit, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  visit(value, path);
  for (const [key, child] of Object.entries(value)) {
    walk(child, visit, `${path}.${key}`);
  }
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

function request(images, { references = true } = {}) {
  return {
    analysisId: "schema-v3-analysis",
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
      officialProductReferences: references ? [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: null,
        imageRole: "boxFront",
        edition: null,
        asset: null,
        observations: [],
      }] : [],
      reviewedCases: references ? [{
        caseId: "case-1",
        productId: "product-1",
        edition: null,
        evidenceStrength: "expert_reviewed",
        label: "comparison",
        observations: [],
        assets: [],
      }] : [],
    },
    contractVersion: "raw-v1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

function allRoleRequest(options) {
  const roles = [
    "boxFront",
    "boxBack",
    "barcode",
    "baseMark",
    "facePaint",
    "figureFull",
    "accessories",
    "purchaseProof",
  ];
  return request(
    roles.map((role, index) => image(`image-${index}`, role)),
    options,
  );
}

function schemaObject() {
  return buildGeminiModelObservationSchema(allRoleRequest());
}

function observationSchema(schema = schemaObject()) {
  return schema.properties.observations.items;
}

function propertyKeys(objectSchema) {
  return Object.keys(objectSchema.properties).sort();
}

function rawObservation(overrides = {}) {
  return {
    imageId: "image-1",
    evidenceKey: "boxFront",
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: null,
    },
    textIntegrity: "coherent",
    textReadings: [],
    signals: [],
    ...overrides,
  };
}

function validateAndSanitize(observation, referenceMatches = []) {
  const inputRequest = request([image("image-1", "boxFront")]);
  const structural = validateAIModelObservationStructuralPayload(
    { observations: [observation], referenceMatches },
    inputRequest,
  );
  return {
    structural,
    sanitized: structural.success
      ? sanitizeAIModelObservationPayload(structural.data)
      : null,
  };
}

test("schema has exact top-level and nested model-only fields", () => {
  const schema = schemaObject();
  assert.deepEqual(propertyKeys(schema), ["observations", "referenceMatches"]);
  const observation = observationSchema(schema);
  assert.deepEqual(propertyKeys(observation), [
    "evidenceKey",
    "identity",
    "imageId",
    "quality",
    "signals",
    "textIntegrity",
    "textReadings",
  ]);
  assert.deepEqual(propertyKeys(observation.properties.quality), [
    "issues",
    "readable",
  ]);
  assert.deepEqual(propertyKeys(observation.properties.identity), [
    "observedProductName",
    "observedProductNumber",
  ]);
  assert.deepEqual(
    propertyKeys(observation.properties.textReadings.items),
    ["completeness", "kind", "region", "value"],
  );
  assert.deepEqual(
    propertyKeys(observation.properties.signals.items),
    [
      "expectedValue",
      "observedValue",
      "referenceIds",
      "region",
      "severity",
      "signalCode",
    ],
  );
  assert.deepEqual(
    propertyKeys(schema.properties.referenceMatches.items),
    ["caseId", "imageIds", "signalCodes", "similarity"],
  );
});

test("every object is strict and compact observation enums cover IDs, roles, and count", () => {
  const schema = schemaObject();
  const nonStrict = [];
  walk(schema, (node, path) => {
    if (node.type === "object" && node.additionalProperties !== false) {
      nonStrict.push(path);
    }
  });
  assert.deepEqual(nonStrict, []);
  assert.equal(schema.properties.observations.minItems, 8);
  assert.equal(schema.properties.observations.maxItems, 8);
  assert.equal("oneOf" in schema.properties.observations.items, false);
  assert.deepEqual(
    observationSchema(schema).properties.imageId.enum,
    Array.from({ length: 8 }, (_, index) => `image-${index}`),
  );
  assert.deepEqual(
    observationSchema(schema).properties.evidenceKey.enum,
    [
      "boxFront",
      "boxBack",
      "barcode",
      "baseMark",
      "facePaint",
      "figureFull",
      "accessories",
      "purchaseProof",
    ],
  );
});

test("quality and region keep only Gemini-supported structural constraints", () => {
  const observation = observationSchema();
  assert.equal(observation.properties.quality.properties.issues.minItems, 1);
  assert.equal(
    observation.properties.quality.properties.issues.items.enum,
    IMAGE_QUALITY_ISSUE_VALUES,
  );
  const region = observation.properties.signals.items
    .properties.region.anyOf[0];
  for (const coordinate of ["x", "y", "width", "height"]) {
    assert.equal(region.properties[coordinate].minimum, 0);
    assert.equal(region.properties[coordinate].maximum, 1);
  }
});

test("text integrity and reading schemas use requested-role unions", () => {
  const allRoles = observationSchema();
  assert.deepEqual(allRoles.properties.textIntegrity.enum, [
    "coherent",
    "limited_anomaly",
    "garbled",
    "unclear",
    "not_applicable",
  ]);
  assert.deepEqual(
    allRoles.properties.textReadings.items.properties.kind.enum,
    MODEL_TEXT_READING_DEFINITIONS.map(({ kind }) => kind),
  );
  assert.equal("oneOf" in allRoles.properties.textReadings.items, false);

  const faceOnly = observationSchema(buildGeminiModelObservationSchema(
    request([image("face", "facePaint")]),
  ));
  assert.deepEqual(faceOnly.properties.textIntegrity.enum, ["not_applicable"]);
  assert.equal(faceOnly.properties.textReadings.maxItems, 0);

  const frontOnly = observationSchema(buildGeminiModelObservationSchema(
    request([image("front", "boxFront")]),
  ));
  assert.equal(
    frontOnly.properties.textIntegrity.enum.includes("not_applicable"),
    false,
  );
  assert.deepEqual(
    frontOnly.properties.textReadings.items.properties.kind.enum,
    MODEL_TEXT_READING_DEFINITIONS
      .filter(({ allowedEvidenceKeys }) => allowedEvidenceKeys.includes("boxFront"))
      .map(({ kind }) => kind),
  );
});

test("signal codes and severities use requested-role Registry unions", () => {
  const observation = observationSchema();
  const expectedDefinitions = MODEL_SIGNAL_DEFINITIONS.filter(
    ({ origin }) => origin === "model_candidate",
  );
  assert.deepEqual(
    observation.properties.signals.items.properties.signalCode.enum,
    expectedDefinitions.map(({ code }) => code),
  );
  assert.deepEqual(
    observation.properties.signals.items.properties.severity.enum,
    [...new Set(expectedDefinitions.flatMap(
      ({ allowedSeverities }) => allowedSeverities,
    ))],
  );
  assert.equal("oneOf" in observation.properties.signals.items, false);

  const front = observationSchema(buildGeminiModelObservationSchema(
    request([image("front", "boxFront")]),
  ));
  assert.deepEqual(
    front.properties.signals.items.properties.signalCode.enum,
    expectedDefinitions
      .filter(({ allowedEvidenceKeys }) => allowedEvidenceKeys.includes("boxFront"))
      .map(({ code }) => code),
  );
});

test("signals use null expected values and request-scoped reference IDs", () => {
  const schema = schemaObject();
  const signal = observationSchema(schema)
    .properties.signals.items.properties;
  assert.deepEqual(signal.expectedValue, { type: "null" });
  assert.deepEqual(signal.referenceIds.items.enum, ["official-1", "case-1"]);

  const withoutReferences = buildGeminiModelObservationSchema(
    allRoleRequest({ references: false }),
  );
  const noReferenceSignal = observationSchema(withoutReferences)
    .properties.signals.items.properties;
  assert.equal(noReferenceSignal.referenceIds.maxItems, 0);
  assert.equal(withoutReferences.properties.referenceMatches.maxItems, 0);
});

test("compact Schema size does not replicate the full observation per image", () => {
  const oneImageRequest = request([image("image-front", "boxFront")]);
  const fiveImageRequest = request([
    image("image-front", "boxFront"),
    image("image-back", "boxBack"),
    image("image-barcode", "barcode"),
    image("image-base", "baseMark"),
    image("image-face", "facePaint"),
  ]);
  const one = buildGeminiModelObservationSchema(oneImageRequest);
  const five = buildGeminiModelObservationSchema(fiveImageRequest);
  const oneBytes = Buffer.byteLength(JSON.stringify(one));
  const fiveBytes = Buffer.byteLength(JSON.stringify(five));

  assert.equal("oneOf" in one.properties.observations.items, false);
  assert.equal("oneOf" in five.properties.observations.items, false);
  assert.equal(fiveBytes < oneBytes * 2, true, `${oneBytes}:${fiveBytes}`);
  assert.deepEqual(
    buildGeminiModelObservationSchema(fiveImageRequest),
    five,
  );
});

test("reference matches use cases, image IDs, similarity, and candidate codes", () => {
  const schema = schemaObject();
  const match = schema.properties.referenceMatches;
  assert.equal(match.maxItems, 1);
  assert.deepEqual(match.items.properties.caseId.enum, ["case-1"]);
  assert.deepEqual(
    match.items.properties.imageIds.items.enum,
    Array.from({ length: 8 }, (_, index) => `image-${index}`),
  );
  assert.equal(
    match.items.properties.similarity.enum,
    REFERENCE_SIMILARITY_VALUES,
  );
  assert.deepEqual(
    match.items.properties.signalCodes.items.enum,
    MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  );
  assert.equal(
    SERVER_DERIVED_SIGNAL_CODE_VALUES.some((code) =>
      match.items.properties.signalCodes.items.enum.includes(code)
    ),
    false,
  );
});

test("server-owned fields and unsupported keywords are absent recursively", () => {
  const schema = schemaObject();
  const forbidden = [];
  const unsupported = [];
  walk(schema, (node, path) => {
    for (const key of Object.keys(node)) {
      if (UNSUPPORTED_KEYWORDS.has(key)) unsupported.push(`${path}.${key}`);
    }
    if (node.properties && typeof node.properties === "object") {
      for (const key of Object.keys(node.properties)) {
        if (SERVER_OWNED_FIELDS.has(key)) forbidden.push(`${path}.${key}`);
      }
    }
  });
  assert.deepEqual(forbidden, []);
  assert.deepEqual(unsupported, []);
  const serialized = JSON.stringify(schema);
  for (const code of SERVER_DERIVED_SIGNAL_CODE_VALUES) {
    assert.equal(serialized.includes(code), false);
  }
});

test("runtime layers retain semantic defenses omitted from Schema", () => {
  const relationshipRequest = request([image("image-1", "boxFront")]);
  const relationshipResult = validateAIModelObservationStructuralPayload({
    observations: [{
      ...rawObservation(),
      evidenceKey: "boxBack",
    }],
    referenceMatches: [],
  }, relationshipRequest);
  assert.equal(relationshipResult.success, false);
  assert.equal(relationshipResult.fatalIssues.some(({ path, code }) =>
    path === "$.observations[0].evidenceKey"
    && code === "evidence_key_mismatch"
  ), true);

  const fatalMutations = [
    ["empty string", (value) => {
      value.signals = [{
        signalCode: "",
        severity: "weak",
        region: null,
        observedValue: "x",
        expectedValue: null,
        referenceIds: [],
      }];
    }],
    ["duplicate issue", (value) => {
      value.quality.issues = ["blur", "blur"];
    }],
    ["none mixed", (value) => {
      value.quality.issues = ["none", "blur"];
    }],
    ["zero width", (value) => {
      value.signals = [signalFixture({
        region: { x: 0, y: 0, width: 0, height: 0.5 },
      })];
    }],
    ["out of bounds", (value) => {
      value.signals = [signalFixture({
        region: { x: 0.8, y: 0, width: 0.3, height: 0.5 },
      })];
    }],
  ];
  for (const [, mutate] of fatalMutations) {
    const value = rawObservation();
    mutate(value);
    assert.equal(validateAndSanitize(value).structural.success, false);
  }

  const recoverableMutations = [
    ["unknown reading", (value) => {
      value.textReadings = [{
        kind: "unknown_kind",
        value: "text",
        completeness: "complete",
        region: null,
      }];
    }],
    ["unknown signal", (value) => {
      value.signals = [signalFixture({ signalCode: "unknown_signal" })];
    }],
    ["server signal", (value) => {
      value.signals = [signalFixture({
        signalCode: "product_number_mismatch",
        severity: "clear",
      })];
    }],
    ["role mismatch", (value) => {
      value.signals = [signalFixture({
        signalCode: "paint_boundary_irregularity",
      })];
    }],
    ["unsafe value", (value) => {
      value.signals = [signalFixture({ observedValue: "x\nsecret" })];
    }],
  ];
  for (const [, mutate] of recoverableMutations) {
    const value = rawObservation();
    mutate(value);
    const result = validateAndSanitize(value);
    assert.equal(result.structural.success, true);
    assert.equal(result.sanitized.recoverableIssues.length > 0, true);
  }

  const connectedSignal = signalFixture({
    referenceIds: ["case-1"],
  });
  const disconnectedMatch = [{
    caseId: "case-1",
    similarity: "low",
    imageIds: ["image-1"],
    signalCodes: ["garbled_print"],
  }];
  const result = validateAndSanitize(
    { ...rawObservation(), signals: [connectedSignal] },
    disconnectedMatch,
  );
  assert.equal(result.structural.success, true);
  assert.equal(result.sanitized.data.referenceMatches.length, 0);
  assert.equal(result.sanitized.recoverableIssues.some(({ code }) =>
    code === "reference_match_removed"
  ), true);
});

function signalFixture(overrides = {}) {
  return {
    signalCode: "unexpected_visible_text",
    severity: "weak",
    region: null,
    observedValue: "visible text",
    expectedValue: null,
    referenceIds: [],
    ...overrides,
  };
}

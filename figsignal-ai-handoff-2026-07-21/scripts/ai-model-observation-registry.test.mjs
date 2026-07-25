import assert from "node:assert/strict";
import test from "node:test";

import {
  EVIDENCE_KEYS,
  SIGNAL_SEVERITY_VALUES,
} from "../app/api/analyze/contracts/common.ts";
import {
  AI_MODEL_IDENTITY_KEYS,
  AI_MODEL_IMAGE_OBSERVATION_KEYS,
  AI_MODEL_IMAGE_QUALITY_KEYS,
  AI_MODEL_OBSERVATION_PAYLOAD_KEYS,
  AI_MODEL_REFERENCE_MATCH_KEYS,
  AI_MODEL_SIGNAL_KEYS,
  AI_MODEL_TEXT_READING_KEYS,
} from "../app/api/analyze/providers/ai-model-observation-payload.ts";
import {
  MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_DEFINITIONS,
  MODEL_TEXT_READING_COMPLETENESS_VALUES,
  MODEL_TEXT_READING_DEFINITIONS,
  MODEL_TEXT_READING_KIND_VALUES,
  SERVER_DERIVED_SIGNAL_CODE_VALUES,
} from "../app/api/analyze/providers/ai-model-observation-registry.ts";

const EXPECTED_MODEL_CANDIDATE_CODES = [
  "unexpected_visible_text",
  "garbled_print",
  "paint_boundary_irregularity",
  "base_mark_text_anomaly",
];

const EXPECTED_SERVER_DERIVED_CODES = [
  "jan_mismatch",
  "product_number_mismatch",
  "cross_image_barcode_conflict",
];

const EXPECTED_TEXT_READING_KINDS = [
  "jan_code",
  "product_number",
  "manufacturer",
  "copyright",
  "warning_text",
];

function assertUnique(values, label) {
  assert.equal(new Set(values).size, values.length, `${label} must not contain duplicates`);
}

function definitionByCode(code) {
  const definition = MODEL_SIGNAL_DEFINITIONS.find((candidate) => candidate.code === code);
  assert.ok(definition, `Missing signal definition: ${code}`);
  return definition;
}

function readingByKind(kind) {
  const definition = MODEL_TEXT_READING_DEFINITIONS.find((candidate) => candidate.kind === kind);
  assert.ok(definition, `Missing text reading definition: ${kind}`);
  return definition;
}

test("signal registry has exactly seven unique codes partitioned by origin", () => {
  assert.equal(MODEL_SIGNAL_CODE_VALUES.length, 7);
  assertUnique(MODEL_SIGNAL_CODE_VALUES, "signal codes");
  assert.deepEqual(MODEL_CANDIDATE_SIGNAL_CODE_VALUES, EXPECTED_MODEL_CANDIDATE_CODES);
  assert.deepEqual(SERVER_DERIVED_SIGNAL_CODE_VALUES, EXPECTED_SERVER_DERIVED_CODES);

  const partition = [
    ...MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
    ...SERVER_DERIVED_SIGNAL_CODE_VALUES,
  ];
  assert.deepEqual(new Set(partition), new Set(MODEL_SIGNAL_CODE_VALUES));
  assert.equal(partition.length, MODEL_SIGNAL_CODE_VALUES.length);
});

test("all signal roles and severities reuse common contract values", () => {
  const evidenceKeys = new Set(EVIDENCE_KEYS);
  const severities = new Set(SIGNAL_SEVERITY_VALUES);

  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    assert.ok(definition.allowedEvidenceKeys.length > 0);
    assert.ok(definition.allowedEvidenceKeys.every((key) => evidenceKeys.has(key)));
    assert.ok(definition.allowedSeverities.length > 0);
    assert.ok(definition.allowedSeverities.every((severity) => severities.has(severity)));
  }
});

test("model candidate signals only use direct grounding and never clear severity", () => {
  const candidates = MODEL_SIGNAL_DEFINITIONS.filter(
    (definition) => definition.origin === "model_candidate",
  );
  assert.equal(candidates.length, 4);

  for (const definition of candidates) {
    assert.equal(definition.grounding.type, "direct_observation");
    assert.equal(definition.grounding.expectedValueRequired, false);
    assert.equal(definition.grounding.observedValueRequired, true);
    assert.equal(
      Number.isFinite(definition.grounding.observedValueMaxLength)
        && Number.isInteger(definition.grounding.observedValueMaxLength)
        && definition.grounding.observedValueMaxLength > 0,
      true,
    );
    assert.equal(definition.allowedSeverities.includes("clear"), false);
  }

  assert.deepEqual(definitionByCode("unexpected_visible_text").allowedSeverities, ["info", "weak"]);
  for (const code of [
    "garbled_print",
    "paint_boundary_irregularity",
    "base_mark_text_anomaly",
  ]) {
    assert.deepEqual(definitionByCode(code).allowedSeverities, ["weak"]);
  }
});

test("server derived signals have fixed clear severity and complete grounding metadata", () => {
  const derived = MODEL_SIGNAL_DEFINITIONS.filter(
    (definition) => definition.origin === "server_derived",
  );
  assert.equal(derived.length, 3);
  for (const definition of derived) {
    assert.ok(["product_metadata", "cross_image"].includes(definition.grounding.type));
    assert.deepEqual(definition.allowedSeverities, ["clear"]);
  }

  assert.deepEqual(definitionByCode("jan_mismatch").grounding, {
    type: "product_metadata",
    readingKind: "jan_code",
    productField: "janCode",
    requiredCompleteness: "complete",
  });
  assert.deepEqual(definitionByCode("product_number_mismatch").grounding, {
    type: "product_metadata",
    readingKind: "product_number",
    productField: "nendoroidNumber",
    requiredCompleteness: "complete",
  });
  assert.deepEqual(definitionByCode("cross_image_barcode_conflict").grounding, {
    type: "cross_image",
    readingKind: "jan_code",
    requiredCompleteness: "complete",
    minimumImages: 2,
  });
});

test("text reading registry has exactly five unique kinds and no other escape hatch", () => {
  assert.deepEqual(MODEL_TEXT_READING_KIND_VALUES, EXPECTED_TEXT_READING_KINDS);
  assertUnique(MODEL_TEXT_READING_KIND_VALUES, "text reading kinds");
  assert.equal(MODEL_TEXT_READING_KIND_VALUES.includes("other"), false);
});

test("text reading definitions contain reusable validation metadata", () => {
  const evidenceKeys = new Set(EVIDENCE_KEYS);
  const completenessValues = new Set(MODEL_TEXT_READING_COMPLETENESS_VALUES);

  for (const definition of MODEL_TEXT_READING_DEFINITIONS) {
    assert.ok(definition.allowedEvidenceKeys.length > 0);
    assert.ok(definition.allowedEvidenceKeys.every((key) => evidenceKeys.has(key)));
    assert.ok(Number.isInteger(definition.maxLength) && definition.maxLength > 0);
    assert.ok(definition.allowedCompleteness.length > 0);
    assert.ok(
      definition.allowedCompleteness.every((value) => completenessValues.has(value)),
    );
  }

  assert.deepEqual(readingByKind("jan_code"), {
    kind: "jan_code",
    allowedEvidenceKeys: ["barcode", "boxBack"],
    maxLength: 32,
    allowedCompleteness: ["complete", "partial"],
    autoDisplay: "complete_only",
    productField: "janCode",
    characterPolicy: "jan_digits_with_separators",
    normalization: "jan_digits",
  });
  assert.equal(readingByKind("product_number").productField, "nendoroidNumber");
  assert.deepEqual(readingByKind("warning_text").allowedEvidenceKeys, ["boxBack"]);
  assert.equal(readingByKind("copyright").autoDisplay, "never");
  assert.equal(readingByKind("warning_text").autoDisplay, "never");
});

test("model-only runtime key arrays exactly describe the raw contract", () => {
  assert.deepEqual(AI_MODEL_OBSERVATION_PAYLOAD_KEYS, [
    "observations",
    "referenceMatches",
  ]);
  assert.deepEqual(AI_MODEL_IMAGE_OBSERVATION_KEYS, [
    "imageId",
    "evidenceKey",
    "quality",
    "identity",
    "textIntegrity",
    "textReadings",
    "signals",
  ]);
  assert.deepEqual(AI_MODEL_IMAGE_QUALITY_KEYS, ["readable", "issues"]);
  assert.deepEqual(AI_MODEL_IDENTITY_KEYS, [
    "observedProductNumber",
    "observedProductName",
  ]);
  assert.deepEqual(AI_MODEL_TEXT_READING_KEYS, [
    "kind",
    "value",
    "completeness",
    "region",
  ]);
  assert.deepEqual(AI_MODEL_SIGNAL_KEYS, [
    "signalCode",
    "severity",
    "region",
    "observedValue",
    "expectedValue",
    "referenceIds",
  ]);
  assert.deepEqual(AI_MODEL_REFERENCE_MATCH_KEYS, [
    "caseId",
    "similarity",
    "imageIds",
    "signalCodes",
  ]);

  for (const forbidden of ["status", "narrative", "visibleFacts"]) {
    assert.equal(AI_MODEL_IMAGE_OBSERVATION_KEYS.includes(forbidden), false);
  }
  for (const forbidden of ["status", "reason"]) {
    assert.equal(AI_MODEL_IDENTITY_KEYS.includes(forbidden), false);
  }
  assert.equal(AI_MODEL_IMAGE_QUALITY_KEYS.includes("recaptureNeeded"), false);
  assert.equal(AI_MODEL_SIGNAL_KEYS.includes("modelScore"), false);
  assert.equal(AI_MODEL_REFERENCE_MATCH_KEYS.includes("reason"), false);
  assert.equal(
    MODEL_CANDIDATE_SIGNAL_CODE_VALUES.some((code) =>
      SERVER_DERIVED_SIGNAL_CODE_VALUES.includes(code)
    ),
    false,
  );
});

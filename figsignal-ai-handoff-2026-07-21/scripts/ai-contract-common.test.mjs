import assert from "node:assert/strict";
import test from "node:test";

import {
  CASE_LABEL_VALUES,
  EVIDENCE_KEYS,
  EVIDENCE_STRENGTH_VALUES,
  OPTIONAL_EVIDENCE_KEYS,
  REQUIRED_EVIDENCE_KEYS,
  getImageRequirement,
  isEvidenceKey,
  isOptionalEvidenceKey,
  isRequiredEvidenceKey,
} from "../app/api/analyze/contracts/common.ts";

test("evidence roles contain exactly five required and three optional keys", () => {
  assert.equal(REQUIRED_EVIDENCE_KEYS.length, 5);
  assert.equal(OPTIONAL_EVIDENCE_KEYS.length, 3);
});

test("all evidence roles are unique and exclude the legacy parts key", () => {
  assert.equal(EVIDENCE_KEYS.length, 8);
  assert.equal(new Set(EVIDENCE_KEYS).size, EVIDENCE_KEYS.length);
  assert.equal(EVIDENCE_KEYS.includes("parts"), false);
});

test("known evidence roles resolve to the expected requirement", () => {
  assert.equal(getImageRequirement("boxFront"), "required");
  assert.equal(getImageRequirement("accessories"), "optional");
});

test("external values are narrowed with the evidence key runtime guard", () => {
  assert.equal(isEvidenceKey("boxFront"), true);
  assert.equal(isEvidenceKey("accessories"), true);
  assert.equal(isEvidenceKey("parts"), false);
  assert.equal(isEvidenceKey("unknown"), false);
  assert.equal(isEvidenceKey(null), false);
  assert.equal(isEvidenceKey(123), false);
  assert.equal(isEvidenceKey({ key: "boxFront" }), false);
});

test("정가품 상태와 근거 강도를 구분한다", () => {
  assert.equal(CASE_LABEL_VALUES.includes("uncertain"), true);
  assert.equal(EVIDENCE_STRENGTH_VALUES.includes("uncertain"), false);
});

test("every evidence role belongs to exactly one requirement set", () => {
  for (const key of EVIDENCE_KEYS) {
    assert.notEqual(isRequiredEvidenceKey(key), isOptionalEvidenceKey(key));
  }
});

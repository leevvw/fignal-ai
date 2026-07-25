import assert from "node:assert/strict";
import test from "node:test";

import {
  IMAGE_QUALITY_ISSUE_VALUES,
} from "../app/api/analyze/contracts/common.ts";
import {
  deriveObservationRecaptureDecisions,
} from "../app/api/analyze/providers/observation-recapture-policy.ts";

function signal() {
  return {
    signalCode: "unexpected_visible_text",
    severity: "weak",
    region: null,
    observedValue: "visible",
    expectedValue: null,
    referenceIds: [],
  };
}

function reading(value, completeness = "complete", kind = "product_number") {
  return {
    kind,
    value,
    completeness,
    region: null,
  };
}

function observation(imageId, evidenceKey, overrides = {}) {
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
    ...overrides,
  };
}

function payload(observations) {
  return { observations, referenceMatches: [] };
}

test("readable image with only none does not need recapture", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("image-1", "boxFront"),
  ]));

  assert.deepEqual(result, [{
    imageId: "image-1",
    recaptureNeeded: false,
  }]);
});

test("unreadable image needs recapture even when issues contains none", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("image-1", "boxFront", {
      quality: { readable: false, issues: ["none"] },
    }),
  ]));

  assert.equal(result[0].recaptureNeeded, true);
});

test("every non-none quality issue independently requires recapture", () => {
  const issues = IMAGE_QUALITY_ISSUE_VALUES.filter((issue) => issue !== "none");
  const input = payload(issues.map((issue, index) =>
    observation(`image-${index}`, "boxFront", {
      quality: { readable: true, issues: [issue] },
    })
  ));

  const result = deriveObservationRecaptureDecisions(input);

  assert.equal(result.length, issues.length);
  assert.ok(result.every(({ recaptureNeeded }) => recaptureNeeded));
});

test("multiple quality issues still produce one true decision", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("image-1", "boxBack", {
      quality: {
        readable: true,
        issues: ["blur", "glare", "cropped"],
      },
    }),
  ]));

  assert.deepEqual(result, [{
    imageId: "image-1",
    recaptureNeeded: true,
  }]);
});

test("required and optional evidence roles use the same quality rule", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("required-good", "boxFront"),
    observation("optional-good", "accessories"),
    observation("required-bad", "facePaint", {
      quality: { readable: true, issues: ["glare"] },
    }),
    observation("optional-bad", "purchaseProof", {
      quality: { readable: false, issues: ["none"] },
    }),
  ]));

  assert.deepEqual(result.map(({ recaptureNeeded }) => recaptureNeeded), [
    false,
    false,
    true,
    true,
  ]);
});

test("non-barcode signals, text integrity, partial readings, and OCR ambiguity do not affect recapture", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("signal", "boxFront", { signals: [signal()] }),
    observation("garbled", "boxBack", { textIntegrity: "garbled" }),
    observation("partial", "boxFront", {
      textReadings: [reading("2069", "partial")],
    }),
    observation("ambiguous", "boxFront", {
      textReadings: [reading("2069"), reading("2068")],
    }),
  ]));

  assert.ok(result.every(({ recaptureNeeded }) => !recaptureNeeded));
});

test("barcode without one unique complete JAN needs recapture", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("missing", "barcode"),
    observation("partial", "barcode", {
      textReadings: [reading("4580590174289", "partial", "jan_code")],
    }),
    observation("ambiguous", "barcode", {
      textReadings: [
        reading("4580590174289", "complete", "jan_code"),
        reading("00000206900", "complete", "jan_code"),
      ],
    }),
  ]));

  assert.deepEqual(result, [
    { imageId: "missing", recaptureNeeded: true },
    { imageId: "partial", recaptureNeeded: true },
    { imageId: "ambiguous", recaptureNeeded: true },
  ]);
});

test("barcode with one normalized complete JAN is task-fit", () => {
  const result = deriveObservationRecaptureDecisions(payload([
    observation("single", "barcode", {
      textReadings: [
        reading("4580590174289", "complete", "jan_code"),
      ],
    }),
    observation("normalized-duplicates", "barcode", {
      textReadings: [
        reading("4580 5901 74289", "complete", "jan_code"),
        reading("4580-5901-74289", "complete", "jan_code"),
      ],
    }),
  ]));

  assert.ok(result.every(({ recaptureNeeded }) => !recaptureNeeded));
});

test("barcode quality issue still needs recapture with a complete JAN", () => {
  const [result] = deriveObservationRecaptureDecisions(payload([
    observation("barcode", "barcode", {
      quality: { readable: true, issues: ["glare"] },
      textReadings: [
        reading("4580590174289", "complete", "jan_code"),
      ],
    }),
  ]));

  assert.equal(result.recaptureNeeded, true);
});

test("policy API accepts only payload and returns no identity or narrative fields", () => {
  assert.equal(deriveObservationRecaptureDecisions.length, 1);
  const [decision] = deriveObservationRecaptureDecisions(payload([
    observation("image-1", "boxFront"),
  ]));

  assert.deepEqual(Object.keys(decision), ["imageId", "recaptureNeeded"]);
  for (const forbidden of ["reason", "userAction", "status"]) {
    assert.equal(Object.hasOwn(decision, forbidden), false);
  }
});

test("output remains ordered, complete, deterministic, new, and input immutable", () => {
  const input = payload([
    observation("second", "figureFull"),
    observation("first", "barcode", {
      quality: { readable: true, issues: ["low_resolution"] },
      textReadings: [
        reading("4580590174289", "complete", "jan_code"),
      ],
    }),
  ]);
  const before = structuredClone(input);

  const first = deriveObservationRecaptureDecisions(input);
  const second = deriveObservationRecaptureDecisions(input);

  assert.deepEqual(first, [
    { imageId: "second", recaptureNeeded: false },
    { imageId: "first", recaptureNeeded: true },
  ]);
  assert.deepEqual(second, first);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.deepEqual(input, before);
});

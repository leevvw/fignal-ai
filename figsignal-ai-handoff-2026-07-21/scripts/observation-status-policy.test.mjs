import assert from "node:assert/strict";
import test from "node:test";

import {
  IDENTITY_CORE_EVIDENCE_KEYS,
  TEXT_APPLICABLE_EVIDENCE_KEYS,
} from "../app/api/analyze/contracts/observation-policy-registry.ts";
import {
  deriveObservationStatusDecisions,
} from "../app/api/analyze/providers/observation-status-policy.ts";

const RELATION_ERROR =
  "Observation status policy input relationships are invalid.";

function observation(imageId, evidenceKey = "boxFront", overrides = {}) {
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

function derived(imageId, signals = []) {
  return { imageId, signals };
}

function clearSignal(signalCode = "product_number_mismatch") {
  return {
    signalCode,
    severity: "clear",
    region: null,
    observedValue: "observed",
    expectedValue: "expected",
    referenceIds: [],
    modelScore: null,
  };
}

function modelSignal(severity) {
  return {
    signalCode: "unexpected_visible_text",
    severity,
    region: null,
    observedValue: "visible",
    expectedValue: null,
    referenceIds: [],
  };
}

function identity(imageId, status = "match") {
  return {
    imageId,
    status,
    observedProductNumber: null,
    observedProductName: null,
  };
}

function recapture(imageId, recaptureNeeded = false) {
  return { imageId, recaptureNeeded };
}

function decide(
  observations,
  {
    derivedSignals = observations.map(({ imageId }) => derived(imageId)),
    identityDecisions = observations.map(({ imageId }) => identity(imageId)),
    recaptureDecisions = observations.map(({ imageId }) => recapture(imageId)),
  } = {},
) {
  return deriveObservationStatusDecisions(
    payload(observations),
    derivedSignals,
    identityDecisions,
    recaptureDecisions,
  );
}

test("clear signal, identity mismatch, and applicable garbled text produce concern", () => {
  const observations = [
    observation("clear"),
    observation("mismatch"),
    observation("garbled", "boxBack", { textIntegrity: "garbled" }),
  ];

  assert.deepEqual(decide(observations, {
    derivedSignals: [
      derived("clear", [clearSignal()]),
      derived("mismatch"),
      derived("garbled"),
    ],
    identityDecisions: [
      identity("clear"),
      identity("mismatch", "mismatch"),
      identity("garbled"),
    ],
    recaptureDecisions: observations.map(({ imageId }) => recapture(imageId)),
  }).map(({ status }) => status), ["concern", "concern", "concern"]);
});

test("concern takes priority over recapture, unreadable quality, and unclear inputs", () => {
  const observations = [
    observation("clear-recapture"),
    observation("mismatch-unreadable", "boxFront", {
      quality: { readable: false, issues: ["blur"] },
    }),
    observation("garbled-unreadable", "boxBack", {
      quality: { readable: false, issues: ["blur"] },
      textIntegrity: "garbled",
    }),
  ];

  const result = decide(observations, {
    derivedSignals: [
      derived("clear-recapture", [clearSignal()]),
      derived("mismatch-unreadable"),
      derived("garbled-unreadable"),
    ],
    identityDecisions: [
      identity("clear-recapture", "unclear"),
      identity("mismatch-unreadable", "mismatch"),
      identity("garbled-unreadable", "unclear"),
    ],
    recaptureDecisions: [
      recapture("clear-recapture", true),
      recapture("mismatch-unreadable", true),
      recapture("garbled-unreadable", true),
    ],
  });

  assert.ok(result.every(({ status }) => status === "concern"));
});

test("clear JAN mismatch remains concern when barcode task fitness also requests recapture", () => {
  const observations = [observation("barcode", "barcode")];
  const result = decide(observations, {
    derivedSignals: [derived("barcode", [clearSignal("jan_mismatch")])],
    identityDecisions: [identity("barcode", "mismatch")],
    recaptureDecisions: [recapture("barcode", true)],
  });

  assert.deepEqual(result, [{ imageId: "barcode", status: "concern" }]);
});

test("weak and info model signals alone do not create concern", () => {
  const observations = [
    observation("weak", "facePaint", { signals: [modelSignal("weak")] }),
    observation("info", "facePaint", { signals: [modelSignal("info")] }),
  ];

  assert.deepEqual(decide(observations).map(({ status }) => status), [
    "match",
    "match",
  ]);
});

test("unreadable quality and recapture decisions produce unclear", () => {
  const observations = [
    observation("unreadable", "facePaint", {
      quality: { readable: false, issues: ["none"] },
    }),
    observation("recapture", "facePaint"),
  ];

  assert.deepEqual(decide(observations, {
    recaptureDecisions: [
      recapture("unreadable"),
      recapture("recapture", true),
    ],
  }).map(({ status }) => status), ["unclear", "unclear"]);
});

test("applicable unclear text and core-role unclear identity produce unclear", () => {
  const observations = [
    observation("text", "purchaseProof", { textIntegrity: "unclear" }),
    observation("identity", "barcode"),
    observation("conflict", "barcode"),
  ];

  assert.deepEqual(decide(observations, {
    identityDecisions: [
      identity("text", "match"),
      identity("identity", "unclear"),
      identity("conflict", "unclear"),
    ],
  }).map(({ status }) => status), ["unclear", "unclear", "unclear"]);
});

test("unclear identity on non-core roles does not prevent match", () => {
  const observations = [
    observation("face", "facePaint"),
    observation("accessories", "accessories"),
    observation("proof", "purchaseProof"),
  ];

  assert.deepEqual(decide(observations, {
    identityDecisions: observations.map(({ imageId }) =>
      identity(imageId, "unclear")
    ),
  }).map(({ status }) => status), ["match", "match", "match"]);
});

test("limited anomaly and non-applicable text do not prevent match", () => {
  const observations = [
    observation("limited", "boxFront", { textIntegrity: "limited_anomaly" }),
    observation("not-applicable", "figureFull"),
  ];

  assert.deepEqual(decide(observations).map(({ status }) => status), [
    "match",
    "match",
  ]);
});

test("role registries contain the exact policy sets without duplicates", () => {
  assert.deepEqual([...TEXT_APPLICABLE_EVIDENCE_KEYS], [
    "boxFront",
    "boxBack",
    "barcode",
    "baseMark",
    "purchaseProof",
  ]);
  assert.deepEqual([...IDENTITY_CORE_EVIDENCE_KEYS], [
    "boxFront",
    "boxBack",
    "barcode",
    "baseMark",
  ]);
  assert.equal(
    new Set(TEXT_APPLICABLE_EVIDENCE_KEYS).size,
    TEXT_APPLICABLE_EVIDENCE_KEYS.length,
  );
  assert.equal(
    new Set(IDENTITY_CORE_EVIDENCE_KEYS).size,
    IDENTITY_CORE_EVIDENCE_KEYS.length,
  );
});

test("relationship arrays may be reordered because they are joined by imageId", () => {
  const observations = [
    observation("first", "facePaint"),
    observation("second", "boxFront"),
  ];
  const result = decide(observations, {
    derivedSignals: [derived("second"), derived("first")],
    identityDecisions: [
      identity("second", "unclear"),
      identity("first", "match"),
    ],
    recaptureDecisions: [
      recapture("second"),
      recapture("first"),
    ],
  });

  assert.deepEqual(result, [
    { imageId: "first", status: "match" },
    { imageId: "second", status: "unclear" },
  ]);
});

test("duplicate, missing, and unknown relationship image IDs are rejected safely", () => {
  const observations = [
    observation("private-image-a"),
    observation("private-image-b"),
  ];
  const validDerived = observations.map(({ imageId }) => derived(imageId));
  const validIdentity = observations.map(({ imageId }) => identity(imageId));
  const validRecapture = observations.map(({ imageId }) => recapture(imageId));
  const invalidInputs = [
    [[derived("private-image-a"), derived("private-image-a")], validIdentity, validRecapture],
    [[derived("private-image-a")], validIdentity, validRecapture],
    [[derived("private-image-a"), derived("unknown-private-value")], validIdentity, validRecapture],
    [validDerived, [identity("private-image-a"), identity("private-image-a")], validRecapture],
    [validDerived, [identity("private-image-a"), identity("unknown-private-value")], validRecapture],
    [validDerived, validIdentity, [recapture("private-image-a")]],
    [validDerived, validIdentity, [recapture("private-image-a"), recapture("unknown-private-value")]],
  ];

  for (const [derivedSignals, identityDecisions, recaptureDecisions] of invalidInputs) {
    assert.throws(
      () => deriveObservationStatusDecisions(
        payload(observations),
        derivedSignals,
        identityDecisions,
        recaptureDecisions,
      ),
      (error) => {
        assert.equal(error.message, RELATION_ERROR);
        assert.doesNotMatch(error.message, /private|unknown/);
        return true;
      },
    );
  }
});

test("output is complete, ordered, minimal, deterministic, and input immutable", () => {
  const observations = [
    observation("second", "facePaint"),
    observation("first", "boxFront"),
  ];
  const inputPayload = payload(observations);
  const derivedSignals = observations.map(({ imageId }) => derived(imageId));
  const identityDecisions = observations.map(({ imageId }) =>
    identity(imageId, imageId === "first" ? "unclear" : "match")
  );
  const recaptureDecisions = observations.map(({ imageId }) => recapture(imageId));
  const before = structuredClone({
    inputPayload,
    derivedSignals,
    identityDecisions,
    recaptureDecisions,
  });

  const first = deriveObservationStatusDecisions(
    inputPayload,
    derivedSignals,
    identityDecisions,
    recaptureDecisions,
  );
  const second = deriveObservationStatusDecisions(
    inputPayload,
    derivedSignals,
    identityDecisions,
    recaptureDecisions,
  );

  assert.deepEqual(first, [
    { imageId: "second", status: "match" },
    { imageId: "first", status: "unclear" },
  ]);
  assert.deepEqual(second, first);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.deepEqual(Object.keys(first[0]), ["imageId", "status"]);
  assert.equal(Object.hasOwn(first[0], "reason"), false);
  assert.equal(Object.hasOwn(first[0], "narrative"), false);
  assert.equal(Object.hasOwn(first[0], "verdict"), false);
  assert.deepEqual({
    inputPayload,
    derivedSignals,
    identityDecisions,
    recaptureDecisions,
  }, before);
});

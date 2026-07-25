import assert from "node:assert/strict";
import test from "node:test";

import {
  MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_DEFINITIONS,
  SERVER_DERIVED_SIGNAL_CODE_VALUES,
} from "../app/api/analyze/providers/ai-model-observation-registry.ts";
import {
  assembleObservationSignals,
} from "../app/api/analyze/providers/observation-signal-assembler.ts";

const RELATION_ERROR =
  "Observation signal assembler input relationships are invalid.";
const CONFIGURATION_ERROR =
  "Observation signal assembler configuration is invalid.";

function modelSignal(signalCode, overrides = {}) {
  return {
    signalCode,
    severity: "weak",
    region: null,
    observedValue: "visible value",
    expectedValue: null,
    referenceIds: [],
    ...overrides,
  };
}

function derivedSignal(signalCode, overrides = {}) {
  return {
    signalCode,
    severity: "clear",
    region: null,
    observedValue: "observed value",
    expectedValue: "expected value",
    referenceIds: [],
    modelScore: null,
    ...overrides,
  };
}

function observation(imageId, signals = []) {
  return {
    imageId,
    evidenceKey: "boxFront",
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: null,
    },
    textIntegrity: "coherent",
    textReadings: [],
    signals,
  };
}

function payload(observations) {
  return { observations, referenceMatches: [] };
}

function derived(imageId, signals = []) {
  return { imageId, signals };
}

test("assembles model-only, server-only, combined, and empty images in payload order", () => {
  const input = payload([
    observation("model", [modelSignal("unexpected_visible_text")]),
    observation("server"),
    observation("combined", [modelSignal("garbled_print")]),
    observation("empty"),
  ]);
  const result = assembleObservationSignals(input, [
    derived("combined", [derivedSignal("product_number_mismatch")]),
    derived("empty"),
    derived("server", [derivedSignal("jan_mismatch")]),
    derived("model"),
  ]);

  assert.deepEqual(result.map(({ imageId }) => imageId), [
    "model",
    "server",
    "combined",
    "empty",
  ]);
  assert.deepEqual(result.map(({ signals }) =>
    signals.map(({ signalCode }) => signalCode)
  ), [
    ["unexpected_visible_text"],
    ["jan_mismatch"],
    ["garbled_print", "product_number_mismatch"],
    [],
  ]);
});

test("always orders model and server signals by Registry declaration", () => {
  const input = payload([
    observation("image-1", [
      modelSignal("base_mark_text_anomaly"),
      modelSignal("unexpected_visible_text"),
      modelSignal("paint_boundary_irregularity"),
      modelSignal("garbled_print"),
    ]),
  ]);
  const result = assembleObservationSignals(input, [
    derived("image-1", [
      derivedSignal("cross_image_barcode_conflict"),
      derivedSignal("product_number_mismatch"),
      derivedSignal("jan_mismatch"),
    ]),
  ]);

  assert.deepEqual(
    result[0].signals.map(({ signalCode }) => signalCode),
    MODEL_SIGNAL_CODE_VALUES,
  );
});

test("Registry codes are unique and origins remain disjoint", () => {
  assert.equal(
    new Set(MODEL_SIGNAL_CODE_VALUES).size,
    MODEL_SIGNAL_DEFINITIONS.length,
  );
  const modelCodes = new Set(MODEL_CANDIDATE_SIGNAL_CODE_VALUES);
  assert.ok(
    SERVER_DERIVED_SIGNAL_CODE_VALUES.every((code) => !modelCodes.has(code)),
  );
});

test("merges duplicate model candidates using first values and strongest severity", () => {
  const firstRegion = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  const input = payload([
    observation("image-1", [
      modelSignal("unexpected_visible_text", {
        severity: "info",
        region: firstRegion,
        observedValue: "first observation",
        expectedValue: "must not survive",
      }),
      modelSignal("unexpected_visible_text", {
        severity: "weak",
        region: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 },
        observedValue: "second observation",
      }),
    ]),
  ]);
  const [assembled] = assembleObservationSignals(input, [derived("image-1")]);
  const [signal] = assembled.signals;

  assert.equal(assembled.signals.length, 1);
  assert.equal(signal.severity, "weak");
  assert.deepEqual(signal.region, firstRegion);
  assert.notEqual(signal.region, firstRegion);
  assert.equal(signal.observedValue, "first observation");
  assert.equal(signal.expectedValue, null);
  assert.equal(signal.modelScore, null);
});

test("all-info duplicates remain info", () => {
  const input = payload([
    observation("image-1", [
      modelSignal("unexpected_visible_text", { severity: "info" }),
      modelSignal("unexpected_visible_text", { severity: "info" }),
    ]),
  ]);

  assert.equal(
    assembleObservationSignals(input, [derived("image-1")])
      [0].signals[0].severity,
    "info",
  );
});

test("merges reference IDs in first appearance order without duplicates", () => {
  const input = payload([
    observation("image-1", [
      modelSignal("unexpected_visible_text", {
        referenceIds: ["case-2", "case-1"],
      }),
      modelSignal("unexpected_visible_text", {
        referenceIds: ["case-1", "case-3", "case-2"],
      }),
    ]),
  ]);

  assert.deepEqual(
    assembleObservationSignals(input, [derived("image-1")])
      [0].signals[0].referenceIds,
    ["case-2", "case-1", "case-3"],
  );
});

test("copies server-derived values, region, arrays, and fixed fields", () => {
  const region = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
  const source = derivedSignal("jan_mismatch", {
    region,
    observedValue: "111",
    expectedValue: "222",
  });
  const [signal] = assembleObservationSignals(
    payload([observation("image-1")]),
    [derived("image-1", [source])],
  )[0].signals;

  assert.deepEqual(signal, {
    signalCode: "jan_mismatch",
    severity: "clear",
    region,
    observedValue: "111",
    expectedValue: "222",
    referenceIds: [],
    modelScore: null,
  });
  assert.notEqual(signal, source);
  assert.notEqual(signal.region, region);
  assert.notEqual(signal.referenceIds, source.referenceIds);
});

test("duplicate server-derived code fails with a fixed safe configuration error", () => {
  assert.throws(
    () => assembleObservationSignals(
      payload([observation("private-image")]),
      [derived("private-image", [
        derivedSignal("jan_mismatch"),
        derivedSignal("jan_mismatch"),
      ])],
    ),
    (error) => {
      assert.equal(error.message, CONFIGURATION_ERROR);
      assert.doesNotMatch(error.message, /private|jan/);
      return true;
    },
  );
});

test("derived image relationships reject duplicates, omissions, and unknown IDs safely", () => {
  const input = payload([
    observation("private-a"),
    observation("private-b"),
  ]);
  const invalidInputs = [
    [derived("private-a")],
    [derived("private-a"), derived("private-a")],
    [derived("private-a"), derived("unknown-private-value")],
  ];

  for (const derivedSignals of invalidInputs) {
    assert.throws(
      () => assembleObservationSignals(input, derivedSignals),
      (error) => {
        assert.equal(error.message, RELATION_ERROR);
        assert.doesNotMatch(error.message, /private|unknown/);
        return true;
      },
    );
  }
});

test("unregistered and wrong-origin signal codes fail safely", () => {
  const invalidCases = [
    [
      payload([observation("image-1", [modelSignal("unknown-model-code")])]),
      [derived("image-1")],
    ],
    [
      payload([observation("image-1", [modelSignal("jan_mismatch")])]),
      [derived("image-1")],
    ],
    [
      payload([observation("image-1")]),
      [derived("image-1", [derivedSignal("unknown-server-code")])],
    ],
    [
      payload([observation("image-1")]),
      [derived("image-1", [derivedSignal("garbled_print")])],
    ],
  ];

  for (const [input, derivedSignals] of invalidCases) {
    assert.throws(
      () => assembleObservationSignals(input, derivedSignals),
      (error) => {
        assert.equal(error.message, CONFIGURATION_ERROR);
        assert.doesNotMatch(error.message, /unknown|jan|garbled/);
        return true;
      },
    );
  }
});

test("output uses the final signal keys, unique codes, fresh data, and deterministic values", () => {
  const input = payload([
    observation("image-1", [
      modelSignal("unexpected_visible_text", {
        region: { x: 0, y: 0, width: 1, height: 1 },
        referenceIds: ["case-1"],
      }),
    ]),
  ]);
  const derivedSignals = [
    derived("image-1", [derivedSignal("product_number_mismatch")]),
  ];
  const before = structuredClone({ input, derivedSignals });

  const first = assembleObservationSignals(input, derivedSignals);
  const second = assembleObservationSignals(input, derivedSignals);

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[0].signals, second[0].signals);
  assert.deepEqual(Object.keys(first[0].signals[0]), [
    "signalCode",
    "severity",
    "region",
    "observedValue",
    "expectedValue",
    "referenceIds",
    "modelScore",
  ]);
  assert.equal(
    new Set(first[0].signals.map(({ signalCode }) => signalCode)).size,
    first[0].signals.length,
  );
  assert.deepEqual({ input, derivedSignals }, before);
});

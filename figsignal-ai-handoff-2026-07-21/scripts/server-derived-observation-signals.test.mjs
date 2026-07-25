import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeAIModelTextReadingValue,
} from "../app/api/analyze/providers/ai-model-observation-normalization.ts";
import {
  deriveServerObservationSignals,
  findAmbiguousCompleteReadings,
} from "../app/api/analyze/providers/server-derived-observation-signals.ts";

function request(overrides = {}) {
  return {
    analysisId: "analysis-1",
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
      janCode: "4580590171605",
      expectedAccessories: [],
      ...overrides,
    },
    images: [],
    references: {
      officialProductReferences: [],
      reviewedCases: [],
    },
    contractVersion: "contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-24T00:00:00.000Z",
  };
}

function reading(kind, value, overrides = {}) {
  return {
    kind,
    value,
    completeness: "complete",
    region: null,
    ...overrides,
  };
}

function candidateSignal() {
  return {
    signalCode: "unexpected_visible_text",
    severity: "weak",
    region: null,
    observedValue: "visible",
    expectedValue: null,
    referenceIds: [],
  };
}

function observation(imageId, evidenceKey, textReadings = [], signals = []) {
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
    textReadings,
    signals,
  };
}

function payload(observations) {
  return { observations, referenceMatches: [] };
}

test("returns every image in payload order without copying model candidate signals", () => {
  const input = payload([
    observation("image-2", "facePaint", [], [candidateSignal()]),
    observation("image-1", "boxFront"),
  ]);
  const requestInput = request();
  const payloadBefore = structuredClone(input);
  const requestBefore = structuredClone(requestInput);

  const first = deriveServerObservationSignals(input, requestInput);
  const second = deriveServerObservationSignals(input, requestInput);

  assert.deepEqual(first, [
    { imageId: "image-2", signals: [] },
    { imageId: "image-1", signals: [] },
  ]);
  assert.deepEqual(second, first);
  assert.deepEqual(input, payloadBefore);
  assert.deepEqual(requestInput, requestBefore);
});

test("derives JAN mismatches for allowed complete readings and preserves region", () => {
  const region = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  const input = payload([
    observation("barcode-image", "barcode", [
      reading("jan_code", "9999999999999", { region }),
      reading("jan_code", "9999999999999", { region }),
    ]),
    observation("back-image", "boxBack", [
      reading("jan_code", "8888888888888"),
    ]),
  ]);

  const result = deriveServerObservationSignals(input, request());

  assert.deepEqual(result[0].signals[0], {
    signalCode: "jan_mismatch",
    severity: "clear",
    region,
    observedValue: "9999999999999",
    expectedValue: "4580590171605",
    referenceIds: [],
    modelScore: null,
  });
  assert.equal(
    result[0].signals.filter(({ signalCode }) => signalCode === "jan_mismatch").length,
    1,
  );
  assert.equal(result[1].signals[0].signalCode, "jan_mismatch");
});

test("JAN formatting differences and equal values do not create metadata mismatch", () => {
  const input = payload([
    observation("barcode-image", "barcode", [
      reading("jan_code", "4580-5901 71605"),
      reading("jan_code", "4580590171605"),
    ]),
  ]);

  assert.deepEqual(deriveServerObservationSignals(input, request()), [{
    imageId: "barcode-image",
    signals: [],
  }]);
  assert.equal(
    normalizeAIModelTextReadingValue("4580-5901 71605", "jan_digits"),
    "4580590171605",
  );
});

test("JAN metadata absence, partial readings, and disallowed roles create no mismatch", () => {
  const partialAndWrongRole = payload([
    observation("partial", "barcode", [
      reading("jan_code", "9999999999999", { completeness: "partial" }),
    ]),
    observation("wrong-role", "boxFront", [
      reading("jan_code", "9999999999999"),
    ]),
  ]);
  const missingMetadata = payload([
    observation("complete", "barcode", [
      reading("jan_code", "9999999999999"),
    ]),
  ]);

  assert.ok(
    deriveServerObservationSignals(partialAndWrongRole, request())
      .every(({ signals }) => signals.length === 0),
  );
  assert.deepEqual(
    deriveServerObservationSignals(missingMetadata, request({ janCode: null })),
    [{ imageId: "complete", signals: [] }],
  );
});

test("derives product number mismatch with observed and expected values", () => {
  const input = payload([
    observation("front", "boxFront", [
      reading("product_number", "2068"),
    ]),
    observation("mark", "baseMark", [
      reading("product_number", "2067"),
    ]),
  ]);

  const result = deriveServerObservationSignals(input, request());

  for (const entry of result) {
    assert.deepEqual(entry.signals, [{
      signalCode: "product_number_mismatch",
      severity: "clear",
      region: null,
      observedValue: entry.imageId === "front" ? "2068" : "2067",
      expectedValue: "2069",
      referenceIds: [],
      modelScore: null,
    }]);
  }
});

test("product number comparison shares NFKC case and whitespace normalization", () => {
  const input = payload([
    observation("front", "boxFront", [
      reading("product_number", "ＮＯ  2069"),
      reading("product_number", "no 2069"),
    ]),
  ]);

  assert.deepEqual(
    deriveServerObservationSignals(input, request({ nendoroidNumber: "No 2069" })),
    [{ imageId: "front", signals: [] }],
  );
  assert.equal(
    normalizeAIModelTextReadingValue("ＮＯ  2069", "casefold_whitespace"),
    "no 2069",
  );
});

test("product number metadata absence, partial reading, and disallowed role are ignored", () => {
  const partialAndWrongRole = payload([
    observation("partial", "boxBack", [
      reading("product_number", "9999", { completeness: "partial" }),
    ]),
    observation("wrong-role", "facePaint", [
      reading("product_number", "9999"),
    ]),
  ]);
  const missingMetadata = payload([
    observation("complete", "boxFront", [
      reading("product_number", "9999"),
    ]),
  ]);

  assert.ok(
    deriveServerObservationSignals(partialAndWrongRole, request())
      .every(({ signals }) => signals.length === 0),
  );
  assert.deepEqual(
    deriveServerObservationSignals(
      missingMetadata,
      request({ nendoroidNumber: " " }),
    ),
    [{ imageId: "complete", signals: [] }],
  );
});

test("ambiguous product number candidates suppress metadata mismatch", () => {
  const inputs = [
    payload([
      observation("mixed-match", "boxFront", [
        reading("product_number", "2069"),
        reading("product_number", "2068"),
      ]),
    ]),
    payload([
      observation("mixed-mismatch", "boxFront", [
        reading("product_number", "2068"),
        reading("product_number", "2067"),
      ]),
    ]),
  ];

  for (const input of inputs) {
    assert.deepEqual(deriveServerObservationSignals(input, request()), [{
      imageId: input.observations[0].imageId,
      signals: [],
    }]);
    assert.deepEqual(findAmbiguousCompleteReadings(input), [{
      imageId: input.observations[0].imageId,
      kinds: ["product_number"],
    }]);
  }
});

test("equivalent product number readings use the first representative and emit one mismatch", () => {
  const firstRegion = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const input = payload([
    observation("front", "boxFront", [
      reading("product_number", "2068", { region: firstRegion }),
      reading("product_number", "２０６８", {
        region: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
      }),
      reading("product_number", "2068"),
    ]),
  ]);

  const result = deriveServerObservationSignals(input, request());

  assert.deepEqual(result, [{
    imageId: "front",
    signals: [{
      signalCode: "product_number_mismatch",
      severity: "clear",
      region: firstRegion,
      observedValue: "2068",
      expectedValue: "2069",
      referenceIds: [],
      modelScore: null,
    }],
  }]);
  assert.deepEqual(findAmbiguousCompleteReadings(input), [{
    imageId: "front",
    kinds: [],
  }]);
});

test("ambiguous JAN candidates suppress metadata mismatch", () => {
  const input = payload([
    observation("barcode", "barcode", [
      reading("jan_code", "11111"),
      reading("jan_code", "22222"),
    ]),
  ]);

  assert.deepEqual(deriveServerObservationSignals(input, request()), [{
    imageId: "barcode",
    signals: [],
  }]);
  assert.deepEqual(findAmbiguousCompleteReadings(input), [{
    imageId: "barcode",
    kinds: ["jan_code"],
  }]);
});

test("different complete JANs across images create one conflict per image without values", () => {
  const input = payload([
    observation("barcode", "barcode", [reading("jan_code", "111-11")]),
    observation("back", "boxBack", [reading("jan_code", "22222")]),
  ]);

  const result = deriveServerObservationSignals(input, request({ janCode: null }));

  for (const entry of result) {
    assert.deepEqual(entry.signals, [{
      signalCode: "cross_image_barcode_conflict",
      severity: "clear",
      region: null,
      observedValue: null,
      expectedValue: null,
      referenceIds: [],
      modelScore: null,
    }]);
  }
  assert.equal(JSON.stringify(result).includes("11111"), false);
  assert.equal(JSON.stringify(result).includes("22222"), false);
});

test("A A B values mark all three participating images exactly once", () => {
  const input = payload([
    observation("image-a1", "barcode", [reading("jan_code", "11111")]),
    observation("image-a2", "boxBack", [reading("jan_code", "11-111")]),
    observation("image-b", "barcode", [reading("jan_code", "22222")]),
  ]);

  const result = deriveServerObservationSignals(input, request({ janCode: null }));

  assert.deepEqual(
    result.map(({ imageId, signals }) => [imageId, signals.map(({ signalCode }) => signalCode)]),
    [
      ["image-a1", ["cross_image_barcode_conflict"]],
      ["image-a2", ["cross_image_barcode_conflict"]],
      ["image-b", ["cross_image_barcode_conflict"]],
    ],
  );
});

test("cross-image conflict ignores same values, one-image disagreement, and partial readings", () => {
  const inputs = [
    payload([
      observation("barcode", "barcode", [reading("jan_code", "111-11")]),
      observation("back", "boxBack", [reading("jan_code", "11111")]),
    ]),
    payload([
      observation("barcode", "barcode", [
        reading("jan_code", "11111"),
        reading("jan_code", "22222"),
      ]),
    ]),
    payload([
      observation("barcode", "barcode", [reading("jan_code", "11111")]),
      observation("back", "boxBack", [
        reading("jan_code", "22222", { completeness: "partial" }),
      ]),
    ]),
  ];

  for (const input of inputs) {
    assert.ok(
      deriveServerObservationSignals(input, request({ janCode: null }))
        .every(({ signals }) => signals.length === 0),
    );
  }
});

test("ambiguous JAN image is excluded even when another complete image exists", () => {
  const input = payload([
    observation("ambiguous", "barcode", [
      reading("jan_code", "11111"),
      reading("jan_code", "22222"),
    ]),
    observation("resolved", "boxBack", [
      reading("jan_code", "11111"),
    ]),
  ]);
  const before = structuredClone(input);

  const first = deriveServerObservationSignals(input, request({ janCode: null }));
  const second = deriveServerObservationSignals(input, request({ janCode: null }));
  assert.ok(first.every(({ signals }) => signals.length === 0));
  assert.deepEqual(second, first);
  const ambiguity = findAmbiguousCompleteReadings(input);
  assert.deepEqual(ambiguity, [
    { imageId: "ambiguous", kinds: ["jan_code"] },
    { imageId: "resolved", kinds: [] },
  ]);
  const serialized = JSON.stringify(ambiguity);
  assert.equal(serialized.includes("11111"), false);
  assert.equal(serialized.includes("22222"), false);
  assert.deepEqual(input, before);
});

test("partial JAN values do not make a resolved image ambiguous", () => {
  const input = payload([
    observation("barcode", "barcode", [
      reading("jan_code", "11111"),
      reading("jan_code", "99999", { completeness: "partial" }),
    ]),
    observation("back", "boxBack", [
      reading("jan_code", "22222"),
    ]),
  ]);

  const result = deriveServerObservationSignals(input, request({ janCode: null }));
  assert.ok(result.every(({ signals }) =>
    signals.some(({ signalCode }) =>
      signalCode === "cross_image_barcode_conflict"
    )
  ));
  assert.deepEqual(findAmbiguousCompleteReadings(input), [
    { imageId: "barcode", kinds: [] },
    { imageId: "back", kinds: [] },
  ]);
});

test("signals follow server-derived Registry order and reading order", () => {
  const input = payload([
    observation("barcode", "barcode", [
      reading("jan_code", "99-999"),
      reading("jan_code", "99999"),
      reading("product_number", "9999"),
    ]),
    observation("back", "boxBack", [
      reading("jan_code", "77777"),
    ]),
  ]);

  const result = deriveServerObservationSignals(input, request());

  assert.deepEqual(
    result[0].signals.map(({ signalCode, observedValue }) => [
      signalCode,
      observedValue,
    ]),
    [
      ["jan_mismatch", "99-999"],
      ["product_number_mismatch", "9999"],
      ["cross_image_barcode_conflict", null],
    ],
  );
});

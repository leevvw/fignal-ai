import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveObservationIdentityDecisions,
} from "../app/api/analyze/providers/observation-identity-policy.ts";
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
      localizedNames: {
        ko: "넨도로이드 고토 히토리",
        ja: "ねんどろいど 後藤ひとり",
      },
      characterName: "고토 히토리",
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

function decide(input, requestInput = request()) {
  return deriveObservationIdentityDecisions(
    input,
    requestInput,
    deriveServerObservationSignals(input, requestInput),
    findAmbiguousCompleteReadings(input),
  );
}

test("complete matching product number produces match", () => {
  const input = payload([
    observation("front", "boxFront", {
      textReadings: [reading("product_number", "2069")],
    }),
  ]);

  assert.deepEqual(decide(input), [{
    imageId: "front",
    status: "match",
    observedProductNumber: "2069",
    observedProductName: null,
  }]);
});

test("product number mismatch signal takes priority and returns mismatch", () => {
  const input = payload([
    observation("front", "boxFront", {
      textReadings: [reading("product_number", "2068")],
    }),
  ]);

  assert.equal(decide(input)[0].status, "mismatch");
});

test("ambiguous product numbers are unclear and expose no arbitrary number", () => {
  const inputs = [
    ["2069", "2068"],
    ["2068", "2067"],
  ];

  for (const values of inputs) {
    const input = payload([
      observation("front", "boxFront", {
        identity: {
          observedProductNumber: "fallback-must-not-survive",
          observedProductName: null,
        },
        textReadings: values.map((value) => reading("product_number", value)),
      }),
    ]);
    assert.deepEqual(decide(input)[0], {
      imageId: "front",
      status: "unclear",
      observedProductNumber: null,
      observedProductName: null,
    });
  }
});

test("equivalent product numbers use the first original reading", () => {
  const input = payload([
    observation("front", "boxFront", {
      textReadings: [
        reading("product_number", "ＮＯ  2069"),
        reading("product_number", "no 2069"),
      ],
    }),
  ]);

  assert.deepEqual(decide(input, request({ nendoroidNumber: "No 2069" }))[0], {
    imageId: "front",
    status: "match",
    observedProductNumber: "ＮＯ  2069",
    observedProductName: null,
  });
});

test("partial number, missing metadata, and absent identifier remain unclear", () => {
  const inputs = [
    [
      payload([observation("partial", "boxFront", {
        textReadings: [
          reading("product_number", "2069", { completeness: "partial" }),
        ],
      })]),
      request(),
    ],
    [
      payload([observation("metadata", "boxFront", {
        textReadings: [reading("product_number", "2069")],
      })]),
      request({ nendoroidNumber: " " }),
    ],
    [payload([observation("none", "boxFront")]), request()],
  ];

  for (const [input, requestInput] of inputs) {
    assert.equal(decide(input, requestInput)[0].status, "unclear");
  }
});

test("identity number fallback is used only when no comparable complete reading exists", () => {
  const input = payload([
    observation("front", "boxFront", {
      identity: {
        observedProductNumber: "identity-candidate",
        observedProductName: null,
      },
    }),
  ]);

  assert.equal(decide(input)[0].observedProductNumber, "identity-candidate");
});

test("matching complete JAN identifies barcode and boxBack images", () => {
  const input = payload([
    observation("barcode", "barcode", {
      textReadings: [reading("jan_code", "4580-5901 71605")],
    }),
    observation("back", "boxBack", {
      textReadings: [reading("jan_code", "4580590171605")],
    }),
  ]);

  assert.deepEqual(decide(input).map(({ status }) => status), ["match", "match"]);
});

test("JAN mismatch, missing metadata, ambiguity, and cross-image conflict follow priority", () => {
  const mismatch = payload([
    observation("barcode", "barcode", {
      textReadings: [reading("jan_code", "11111")],
    }),
  ]);
  assert.equal(decide(mismatch)[0].status, "mismatch");

  const noMetadata = payload([
    observation("barcode", "barcode", {
      textReadings: [reading("jan_code", "4580590171605")],
    }),
  ]);
  assert.equal(decide(noMetadata, request({ janCode: null }))[0].status, "unclear");

  const ambiguous = payload([
    observation("barcode", "barcode", {
      textReadings: [
        reading("jan_code", "11111"),
        reading("jan_code", "22222"),
      ],
    }),
  ]);
  assert.equal(decide(ambiguous, request({ janCode: null }))[0].status, "unclear");

  const conflict = payload([
    observation("barcode", "barcode", {
      textReadings: [reading("jan_code", "11111")],
    }),
    observation("back", "boxBack", {
      textReadings: [reading("jan_code", "22222")],
    }),
  ]);
  assert.deepEqual(
    decide(conflict, request({ janCode: null })).map(({ status }) => status),
    ["unclear", "unclear"],
  );
});

test("product, localized, and character names are normalized match evidence", () => {
  const input = payload([
    observation("english", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "  ＮＥＮＤＯＲＯＩＤ   HITORI GOTOH ",
      },
    }),
    observation("korean", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "넨도로이드  고토 히토리",
      },
    }),
    observation("japanese", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "ねんどろいど  後藤ひとり",
      },
    }),
    observation("character", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "고토  히토리",
      },
    }),
  ]);

  assert.ok(decide(input).every(({ status }) => status === "match"));
});

test("name mismatch and manufacturer name alone never create mismatch or match", () => {
  const input = payload([
    observation("unknown", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "Different Product",
      },
    }),
    observation("manufacturer", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "Good Smile Company",
      },
    }),
  ]);

  assert.deepEqual(decide(input).map(({ status }) => status), [
    "unclear",
    "unclear",
  ]);
});

test("metadata mismatch overrides matching number or name", () => {
  const numberMatchJanMismatch = payload([
    observation("barcode", "barcode", {
      textReadings: [
        reading("product_number", "2069"),
        reading("jan_code", "11111"),
      ],
    }),
  ]);
  assert.equal(decide(numberMatchJanMismatch)[0].status, "mismatch");

  const nameMatchNumberMismatch = payload([
    observation("front", "boxFront", {
      identity: {
        observedProductNumber: null,
        observedProductName: "Nendoroid Hitori Gotoh",
      },
      textReadings: [reading("product_number", "2068")],
    }),
  ]);
  assert.equal(decide(nameMatchNumberMismatch)[0].status, "mismatch");
});

test("cross-image conflict and OCR ambiguity override otherwise matching evidence", () => {
  const conflict = payload([
    observation("barcode", "barcode", {
      identity: {
        observedProductNumber: null,
        observedProductName: "Nendoroid Hitori Gotoh",
      },
      textReadings: [reading("jan_code", "11111")],
    }),
    observation("back", "boxBack", {
      textReadings: [reading("jan_code", "22222")],
    }),
  ]);
  assert.equal(
    decide(conflict, request({ janCode: null }))[0].status,
    "unclear",
  );

  const ambiguous = payload([
    observation("front", "boxFront", {
      identity: {
        observedProductNumber: null,
        observedProductName: "Nendoroid Hitori Gotoh",
      },
      textReadings: [
        reading("product_number", "2069"),
        reading("product_number", "2068"),
      ],
    }),
  ]);
  assert.equal(decide(ambiguous)[0].status, "unclear");
});

test("output is deterministic, ordered, minimal, and input immutable", () => {
  const input = payload([
    observation("second", "facePaint", {
      identity: {
        observedProductNumber: null,
        observedProductName: "고토 히토리",
      },
    }),
    observation("first", "boxFront"),
  ]);
  const requestInput = request();
  const derived = deriveServerObservationSignals(input, requestInput);
  const ambiguities = findAmbiguousCompleteReadings(input);
  const snapshots = [
    structuredClone(input),
    structuredClone(requestInput),
    structuredClone(derived),
    structuredClone(ambiguities),
  ];

  const first = deriveObservationIdentityDecisions(
    input,
    requestInput,
    derived,
    ambiguities,
  );
  const second = deriveObservationIdentityDecisions(
    input,
    requestInput,
    derived,
    ambiguities,
  );

  assert.deepEqual(first.map(({ imageId }) => imageId), ["second", "first"]);
  assert.deepEqual(second, first);
  assert.deepEqual(
    first.map((decision) => Object.keys(decision)),
    first.map(() => [
      "imageId",
      "status",
      "observedProductNumber",
      "observedProductName",
    ]),
  );
  assert.deepEqual(input, snapshots[0]);
  assert.deepEqual(requestInput, snapshots[1]);
  assert.deepEqual(derived, snapshots[2]);
  assert.deepEqual(ambiguities, snapshots[3]);
});

test("relationship errors use one fixed message without OCR values", () => {
  const secret = "OCR_SECRET_VALUE";
  const input = payload([
    observation("image-1", "boxFront", {
      textReadings: [reading("product_number", secret)],
    }),
  ]);
  const requestInput = request();
  const validDerived = deriveServerObservationSignals(input, requestInput);
  const validAmbiguities = findAmbiguousCompleteReadings(input);
  const invalidInputs = [
    [[], validAmbiguities],
    [[...validDerived, validDerived[0]], validAmbiguities],
    [[{ imageId: "unknown", signals: [] }], validAmbiguities],
    [validDerived, []],
    [validDerived, [{ imageId: "unknown", kinds: [] }]],
  ];

  for (const [derived, ambiguities] of invalidInputs) {
    assert.throws(
      () => deriveObservationIdentityDecisions(
        input,
        requestInput,
        derived,
        ambiguities,
      ),
      (error) => {
        assert.equal(
          error.message,
          "Identity policy input relationships are invalid.",
        );
        assert.equal(error.message.includes(secret), false);
        return true;
      },
    );
  }
});

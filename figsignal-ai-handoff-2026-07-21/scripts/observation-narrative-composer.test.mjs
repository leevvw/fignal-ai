import assert from "node:assert/strict";
import test from "node:test";

import {
  containsForbiddenCertaintyClaim,
} from "../app/api/analyze/contracts/ai-observation-response.ts";
import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  EVIDENCE_KEYS,
} from "../app/api/analyze/contracts/common.ts";
import {
  MODEL_SIGNAL_CODE_VALUES,
  MODEL_SIGNAL_DEFINITIONS,
} from "../app/api/analyze/providers/ai-model-observation-registry.ts";
import {
  composeObservationNarratives,
} from "../app/api/analyze/providers/observation-narrative-composer.ts";
import {
  CONCERN_REVIEW_ACTION,
  CORE_IDENTITY_UNCLEAR_ACTION,
  GARBLED_TEXT_VISIBLE_EVIDENCE,
  IDENTITY_MISMATCH_VISIBLE_EVIDENCE,
  IDENTITY_REASON_TEMPLATES,
  MATCH_CANDIDATE_REVIEW_ACTION,
  MATCH_VISIBLE_EVIDENCE_FALLBACK,
  NON_CORE_UNCLEAR_ACTION,
  OBSERVATION_REASON_TEMPLATES,
  OBSERVATION_TITLE_TEMPLATES,
  QUALITY_LIMIT_VISIBLE_EVIDENCE,
  RECAPTURE_ACTION_TEMPLATES,
  SIGNAL_VISIBLE_EVIDENCE_TEMPLATES,
  UNCLEAR_VISIBLE_EVIDENCE_FALLBACK,
} from "../app/api/analyze/providers/observation-narrative-registry.ts";

const RELATION_ERROR =
  "Observation narrative composer input relationships are invalid.";
const CONFIGURATION_ERROR =
  "Observation narrative composer configuration is invalid.";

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

function signal(signalCode, severity, overrides = {}) {
  return {
    signalCode,
    severity,
    region: null,
    observedValue: null,
    expectedValue: null,
    referenceIds: [],
    modelScore: null,
    ...overrides,
  };
}

function assembled(imageId, signals = []) {
  return { imageId, signals };
}

function identity(imageId, status = "match", overrides = {}) {
  return {
    imageId,
    status,
    observedProductNumber: null,
    observedProductName: null,
    ...overrides,
  };
}

function recapture(imageId, recaptureNeeded = false) {
  return { imageId, recaptureNeeded };
}

function status(imageId, value = "match") {
  return { imageId, status: value };
}

function compose(
  observations,
  {
    assembledSignals = observations.map(({ imageId }) => assembled(imageId)),
    identityDecisions = observations.map(({ imageId }) => identity(imageId)),
    recaptureDecisions = observations.map(({ imageId }) => recapture(imageId)),
    statusDecisions = observations.map(({ imageId }) => status(imageId)),
  } = {},
) {
  return composeObservationNarratives(
    payload(observations),
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  );
}

test("identity reasons use exact fixed templates without observed identifiers", () => {
  const observations = [
    observation("match"),
    observation("mismatch"),
    observation("unclear"),
  ];
  const secretNumber = "SECRET-NUMBER-2069";
  const secretName = "SECRET-PRODUCT-NAME";
  const result = compose(observations, {
    identityDecisions: [
      identity("match", "match", {
        observedProductNumber: secretNumber,
        observedProductName: secretName,
      }),
      identity("mismatch", "mismatch", {
        observedProductNumber: secretNumber,
        observedProductName: secretName,
      }),
      identity("unclear", "unclear", {
        observedProductNumber: secretNumber,
        observedProductName: secretName,
      }),
    ],
    statusDecisions: [
      status("match", "match"),
      status("mismatch", "concern"),
      status("unclear", "unclear"),
    ],
  });

  assert.deepEqual(result.map(({ identityReason }) => identityReason), [
    IDENTITY_REASON_TEMPLATES.match,
    IDENTITY_REASON_TEMPLATES.mismatch,
    IDENTITY_REASON_TEMPLATES.unclear,
  ]);
  assert.doesNotMatch(JSON.stringify(result), /SECRET-NUMBER|SECRET-PRODUCT/);
});

test("status titles and reasons are exact safe templates", () => {
  const observations = [
    observation("match"),
    observation("concern"),
    observation("unclear", "facePaint"),
  ];
  const result = compose(observations, {
    assembledSignals: [
      assembled("match"),
      assembled("concern", [signal("jan_mismatch", "clear")]),
      assembled("unclear"),
    ],
    identityDecisions: [
      identity("match"),
      identity("concern"),
      identity("unclear", "unclear"),
    ],
    statusDecisions: [
      status("match", "match"),
      status("concern", "concern"),
      status("unclear", "unclear"),
    ],
  });

  for (const [index, value] of ["match", "concern", "unclear"].entries()) {
    assert.equal(result[index].narrative.title, OBSERVATION_TITLE_TEMPLATES[value]);
    assert.equal(result[index].narrative.reason, OBSERVATION_REASON_TEMPLATES[value]);
    assert.equal(containsForbiddenCertaintyClaim(result[index].narrative.title), false);
    assert.equal(containsForbiddenCertaintyClaim(result[index].narrative.reason), false);
  }
  assert.equal(result[0].narrative.reason.includes("정품 인증을 의미하지 않습니다"), true);
});

test("all seven registered signal codes use exact fixed evidence templates", () => {
  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    const isConcern = definition.origin === "server_derived";
    const result = compose([observation("image-1")], {
      assembledSignals: [assembled("image-1", [
        signal(
          definition.code,
          isConcern ? "clear" : definition.allowedSeverities[0],
        ),
      ])],
      statusDecisions: [status("image-1", isConcern ? "concern" : "match")],
    });
    assert.equal(
      result[0].narrative.visibleEvidence,
      SIGNAL_VISIBLE_EVIDENCE_TEMPLATES[definition.code],
    );
  }
  assert.deepEqual(
    Object.keys(SIGNAL_VISIBLE_EVIDENCE_TEMPLATES),
    [...MODEL_SIGNAL_CODE_VALUES],
  );
});

test("evidence follows identity, clear, garbled, model, quality, and unclear priority", () => {
  const result = compose([
    observation("image-1", "boxFront", {
      quality: { readable: false, issues: ["blur"] },
      textIntegrity: "garbled",
    }),
  ], {
    assembledSignals: [assembled("image-1", [
      signal("unexpected_visible_text", "weak"),
      signal("jan_mismatch", "clear"),
    ])],
    identityDecisions: [identity("image-1", "mismatch")],
    recaptureDecisions: [recapture("image-1", true)],
    statusDecisions: [status("image-1", "concern")],
  });

  assert.equal(result[0].narrative.visibleEvidence, [
    IDENTITY_MISMATCH_VISIBLE_EVIDENCE,
    SIGNAL_VISIBLE_EVIDENCE_TEMPLATES.jan_mismatch,
    QUALITY_LIMIT_VISIBLE_EVIDENCE,
  ].join(" "));
});

test("Registry order, sentence deduplication, and three-sentence cap are deterministic", () => {
  const result = compose([observation("image-1", "boxFront")], {
    assembledSignals: [assembled("image-1", [
      signal("base_mark_text_anomaly", "weak"),
      signal("garbled_print", "weak"),
      signal("unexpected_visible_text", "weak"),
      signal("product_number_mismatch", "clear"),
      signal("jan_mismatch", "clear"),
      signal("cross_image_barcode_conflict", "clear"),
    ])],
    statusDecisions: [status("image-1", "concern")],
  });

  assert.equal(result[0].narrative.visibleEvidence, [
    SIGNAL_VISIBLE_EVIDENCE_TEMPLATES.jan_mismatch,
    SIGNAL_VISIBLE_EVIDENCE_TEMPLATES.product_number_mismatch,
    SIGNAL_VISIBLE_EVIDENCE_TEMPLATES.cross_image_barcode_conflict,
  ].join(" "));

  const duplicatedMeaning = compose([
    observation("garbled", "boxFront", { textIntegrity: "garbled" }),
  ], {
    assembledSignals: [assembled("garbled", [
      signal("garbled_print", "weak"),
      signal("garbled_print", "weak"),
    ])],
    statusDecisions: [status("garbled", "concern")],
  });
  const sentences = duplicatedMeaning[0].narrative.visibleEvidence.split(". ")
    .map((part) => part.replace(/\.$/, ""));
  assert.equal(new Set(sentences).size, sentences.length);
  assert.match(duplicatedMeaning[0].narrative.visibleEvidence, new RegExp(
    GARBLED_TEXT_VISIBLE_EVIDENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ));
});

test("fallback evidence is used only for match or unclear without evidence", () => {
  const observations = [
    observation("match", "facePaint"),
    observation("unclear", "facePaint"),
  ];
  const result = compose(observations, {
    identityDecisions: [
      identity("match", "match"),
      identity("unclear", "unclear"),
    ],
    statusDecisions: [
      status("match", "match"),
      status("unclear", "unclear"),
    ],
  });

  assert.equal(result[0].narrative.visibleEvidence, MATCH_VISIBLE_EVIDENCE_FALLBACK);
  assert.equal(result[1].narrative.visibleEvidence, UNCLEAR_VISIBLE_EVIDENCE_FALLBACK);
});

test("concern without a structured concern basis fails safely", () => {
  assert.throws(
    () => compose([observation("private-image")], {
      assembledSignals: [assembled("private-image", [
        signal("unexpected_visible_text", "weak"),
      ])],
      statusDecisions: [status("private-image", "concern")],
    }),
    (error) => {
      assert.equal(error.message, CONFIGURATION_ERROR);
      assert.doesNotMatch(error.message, /private|unexpected/);
      return true;
    },
  );
});

test("all eight recapture roles use fixed role-specific actions", () => {
  const observations = EVIDENCE_KEYS.map((evidenceKey) =>
    observation(`image-${evidenceKey}`, evidenceKey, {
      quality: { readable: false, issues: ["blur"] },
    })
  );
  const result = compose(observations, {
    recaptureDecisions: observations.map(({ imageId }) =>
      recapture(imageId, true)
    ),
    statusDecisions: observations.map(({ imageId }) =>
      status(imageId, "unclear")
    ),
  });

  assert.deepEqual(
    result.map(({ narrative }) => narrative.userAction),
    EVIDENCE_KEYS.map((evidenceKey) => RECAPTURE_ACTION_TEMPLATES[evidenceKey]),
  );
});

test("non-recapture actions distinguish concern, core unclear, non-core unclear, and match", () => {
  const observations = [
    observation("concern"),
    observation("core", "barcode"),
    observation("non-core", "facePaint"),
    observation("match", "facePaint"),
  ];
  const result = compose(observations, {
    assembledSignals: [
      assembled("concern", [signal("jan_mismatch", "clear")]),
      assembled("core"),
      assembled("non-core"),
      assembled("match"),
    ],
    identityDecisions: [
      identity("concern"),
      identity("core", "unclear"),
      identity("non-core", "unclear"),
      identity("match"),
    ],
    statusDecisions: [
      status("concern", "concern"),
      status("core", "unclear"),
      status("non-core", "unclear"),
      status("match", "match"),
    ],
  });

  assert.deepEqual(result.map(({ narrative }) => narrative.userAction), [
    CONCERN_REVIEW_ACTION,
    CORE_IDENTITY_UNCLEAR_ACTION,
    NON_CORE_UNCLEAR_ACTION,
    null,
  ]);
});

test("match with info or weak model candidate signal keeps match and recommends neutral review", () => {
  const sensitiveObservedValues = [
    "MOCK TEST DATA",
    "private candidate value",
  ];
  const observations = [
    observation("info", "baseMark"),
    observation("weak", "boxFront"),
    observation("none", "facePaint"),
  ];
  const result = compose(observations, {
    assembledSignals: [
      assembled("info", [
        signal("unexpected_visible_text", "info", {
          observedValue: sensitiveObservedValues[0],
        }),
      ]),
      assembled("weak", [
        signal("garbled_print", "weak", {
          observedValue: sensitiveObservedValues[1],
        }),
      ]),
      assembled("none"),
    ],
    statusDecisions: observations.map(({ imageId }) => status(imageId, "match")),
  });

  assert.deepEqual(result.map(({ narrative }) => narrative.userAction), [
    MATCH_CANDIDATE_REVIEW_ACTION,
    MATCH_CANDIDATE_REVIEW_ACTION,
    null,
  ]);
  assert.ok(result.every(({ narrative }) =>
    narrative.title === OBSERVATION_TITLE_TEMPLATES.match
    && narrative.reason === OBSERVATION_REASON_TEMPLATES.match
  ));
  const serialized = JSON.stringify(result);
  for (const value of sensitiveObservedValues) {
    assert.equal(serialized.includes(value), false);
  }
  assert.equal(containsForbiddenCertaintyClaim(serialized), false);
});

test("recapture action takes priority for concern", () => {
  const result = compose([
    observation("image-1", "barcode", {
      quality: { readable: false, issues: ["blur"] },
    }),
  ], {
    assembledSignals: [assembled("image-1", [
      signal("jan_mismatch", "clear"),
    ])],
    recaptureDecisions: [recapture("image-1", true)],
    statusDecisions: [status("image-1", "concern")],
  });

  assert.equal(
    result[0].narrative.userAction,
    RECAPTURE_ACTION_TEMPLATES.barcode,
  );
  assert.match(result[0].narrative.visibleEvidence, new RegExp(
    QUALITY_LIMIT_VISIBLE_EVIDENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ));
});

test("relationship arrays may be reordered and output remains in payload order", () => {
  const observations = [
    observation("first", "facePaint"),
    observation("second", "boxFront"),
  ];
  const result = compose(observations, {
    assembledSignals: [assembled("second"), assembled("first")],
    identityDecisions: [identity("second", "unclear"), identity("first")],
    recaptureDecisions: [recapture("second"), recapture("first")],
    statusDecisions: [status("second", "unclear"), status("first", "match")],
  });

  assert.deepEqual(result.map(({ imageId }) => imageId), ["first", "second"]);
});

test("each relationship array rejects duplicate, missing, and unknown IDs safely", () => {
  const observations = [
    observation("private-a"),
    observation("private-b"),
  ];
  const validAssembled = observations.map(({ imageId }) => assembled(imageId));
  const validIdentity = observations.map(({ imageId }) => identity(imageId));
  const validRecapture = observations.map(({ imageId }) => recapture(imageId));
  const validStatus = observations.map(({ imageId }) => status(imageId));
  const invalidCases = [
    [[assembled("private-a")], validIdentity, validRecapture, validStatus],
    [[assembled("private-a"), assembled("private-a")], validIdentity, validRecapture, validStatus],
    [[assembled("private-a"), assembled("unknown-value")], validIdentity, validRecapture, validStatus],
    [validAssembled, [identity("private-a")], validRecapture, validStatus],
    [validAssembled, validIdentity, [recapture("private-a"), recapture("private-a")], validStatus],
    [validAssembled, validIdentity, validRecapture, [status("private-a"), status("unknown-value")]],
  ];

  for (const [assembledSignals, identityDecisions, recaptureDecisions, statusDecisions] of invalidCases) {
    assert.throws(
      () => composeObservationNarratives(
        payload(observations),
        assembledSignals,
        identityDecisions,
        recaptureDecisions,
        statusDecisions,
      ),
      (error) => {
        assert.equal(error.message, RELATION_ERROR);
        assert.doesNotMatch(error.message, /private|unknown/);
        return true;
      },
    );
  }
});

test("unknown assembled code fails with a fixed safe configuration error", () => {
  assert.throws(
    () => compose([observation("private-image")], {
      assembledSignals: [assembled("private-image", [
        signal("secret-model-code", "clear"),
      ])],
      statusDecisions: [status("private-image", "concern")],
    }),
    (error) => {
      assert.equal(error.message, CONFIGURATION_ERROR);
      assert.doesNotMatch(error.message, /private|secret/);
      return true;
    },
  );
});

test("sensitive structured values are never inserted into output", () => {
  const sensitiveValues = [
    "AIzaSECRET",
    "data:image/png;base64,SECRET",
    "/private/local/photo.jpg",
    "OCR-SECRET-2069",
    "PRODUCT-SECRET",
    "case-secret",
  ];
  const input = observation("private-image-id", "boxFront", {
    identity: {
      observedProductNumber: sensitiveValues[3],
      observedProductName: sensitiveValues[4],
    },
    textReadings: [{
      kind: "product_number",
      value: sensitiveValues[3],
      completeness: "complete",
      region: null,
    }],
  });
  const result = compose([input], {
    assembledSignals: [assembled("private-image-id", [
      signal("product_number_mismatch", "clear", {
        observedValue: sensitiveValues[3],
        expectedValue: sensitiveValues[4],
        referenceIds: [sensitiveValues[5]],
      }),
    ])],
    identityDecisions: [identity("private-image-id", "mismatch", {
      observedProductNumber: sensitiveValues[3],
      observedProductName: sensitiveValues[4],
    })],
    statusDecisions: [status("private-image-id", "concern")],
  });
  const output = JSON.stringify(result);

  for (const sensitive of sensitiveValues) assert.equal(output.includes(sensitive), false);
  assert.equal(output.includes("private-image-id"), true);
});

test("output is deterministic, minimal, new, and leaves every input unchanged", () => {
  const observations = [observation("image-1", "facePaint")];
  const inputPayload = payload(observations);
  const assembledSignals = [assembled("image-1")];
  const identityDecisions = [identity("image-1")];
  const recaptureDecisions = [recapture("image-1")];
  const statusDecisions = [status("image-1")];
  const before = structuredClone({
    inputPayload,
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  });

  const first = composeObservationNarratives(
    inputPayload,
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  );
  const second = composeObservationNarratives(
    inputPayload,
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  );

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[0].narrative, second[0].narrative);
  assert.deepEqual(Object.keys(first[0]), ["imageId", "identityReason", "narrative"]);
  assert.equal(Object.hasOwn(first[0], "verdict"), false);
  assert.equal(Object.hasOwn(first[0], "confidence"), false);
  assert.deepEqual({
    inputPayload,
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  }, before);
});

test("composed values fit the existing complete response validator", () => {
  const observations = [
    observation("match", "facePaint"),
    observation("concern", "boxFront"),
    observation("unclear", "barcode", {
      quality: { readable: false, issues: ["blur"] },
      textIntegrity: "unclear",
    }),
  ];
  const assembledSignals = [
    assembled("match"),
    assembled("concern", [signal("product_number_mismatch", "clear", {
      observedValue: "999",
      expectedValue: "803",
    })]),
    assembled("unclear"),
  ];
  const identityDecisions = [
    identity("match", "match"),
    identity("concern", "mismatch", { observedProductNumber: "999" }),
    identity("unclear", "unclear"),
  ];
  const recaptureDecisions = [
    recapture("match"),
    recapture("concern"),
    recapture("unclear", true),
  ];
  const statusDecisions = [
    status("match", "match"),
    status("concern", "concern"),
    status("unclear", "unclear"),
  ];
  const composed = composeObservationNarratives(
    payload(observations),
    assembledSignals,
    identityDecisions,
    recaptureDecisions,
    statusDecisions,
  );
  const compositionById = new Map(composed.map((item) => [item.imageId, item]));
  const signalsById = new Map(assembledSignals.map((item) => [item.imageId, item.signals]));
  const identityById = new Map(identityDecisions.map((item) => [item.imageId, item]));
  const recaptureById = new Map(recaptureDecisions.map((item) => [item.imageId, item]));
  const statusById = new Map(statusDecisions.map((item) => [item.imageId, item]));

  const request = {
    analysisId: "analysis-1",
    specimenId: null,
    product: {
      productId: "product-1",
      nendoroidNumber: "803",
      name: "Product",
      localizedNames: {},
      characterName: "Character",
      seriesName: null,
      manufacturer: "Manufacturer",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images: observations.map(({ imageId, evidenceKey }) => ({
      imageId,
      evidenceKey,
      requirement: ["figureFull", "accessories", "purchaseProof"].includes(evidenceKey)
        ? "optional"
        : "required",
      mimeType: "image/jpeg",
      asset: { type: "internalReference", referenceId: `asset-${imageId}` },
    })),
    references: { officialProductReferences: [], reviewedCases: [] },
    contractVersion: "contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00Z",
  };
  const response = {
    analysisId: request.analysisId,
    observations: observations.map((item) => {
      const composition = compositionById.get(item.imageId);
      const identityDecision = identityById.get(item.imageId);
      return {
        imageId: item.imageId,
        evidenceKey: item.evidenceKey,
        status: statusById.get(item.imageId).status,
        quality: {
          readable: item.quality.readable,
          issues: [...item.quality.issues],
          recaptureNeeded: recaptureById.get(item.imageId).recaptureNeeded,
        },
        identityCheck: {
          status: identityDecision.status,
          observedProductNumber: identityDecision.observedProductNumber,
          observedProductName: identityDecision.observedProductName,
          reason: composition.identityReason,
        },
        textIntegrity: item.textIntegrity,
        signals: signalsById.get(item.imageId),
        narrative: composition.narrative,
      };
    }),
    referenceMatches: [],
    modelExecution: {
      provider: "test",
      modelName: "test-model",
      modelVersion: null,
      promptVersion: null,
      knowledgeVersion: null,
      completedAt: "2026-07-25T00:01:00Z",
    },
    contractVersion: request.contractVersion,
  };

  const result = validateAIObservationResponse(response, request);
  assert.equal(result.success, true, JSON.stringify(result));
});

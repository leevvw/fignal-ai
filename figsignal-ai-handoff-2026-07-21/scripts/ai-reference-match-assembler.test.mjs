import assert from "node:assert/strict";
import test from "node:test";

import {
  containsForbiddenCertaintyClaim,
  REFERENCE_SIMILARITY_VALUES,
} from "../app/api/analyze/contracts/ai-observation-response.ts";
import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  assembleAIReferenceMatches,
  REFERENCE_MATCH_REASON_TEMPLATES,
} from "../app/api/analyze/providers/ai-reference-match-assembler.ts";

const RELATION_ERROR =
  "AI reference match assembler input relationships are invalid.";
const CONFIGURATION_ERROR =
  "AI reference match assembler configuration is invalid.";

function modelObservation(imageId, evidenceKey = "boxFront") {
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
  };
}

function payload(observations, referenceMatches = []) {
  return { observations, referenceMatches };
}

function signal(signalCode, caseIds = []) {
  return {
    signalCode,
    severity: "weak",
    region: null,
    observedValue: "sensitive-observed-value",
    expectedValue: null,
    referenceIds: [...caseIds],
    modelScore: null,
  };
}

function observation(imageId, evidenceKey = "boxFront", signals = []) {
  return {
    imageId,
    evidenceKey,
    status: "match",
    quality: { readable: true, issues: ["none"], recaptureNeeded: false },
    identityCheck: {
      status: "match",
      observedProductNumber: null,
      observedProductName: null,
      reason: "사진에서 확인된 제품 식별 정보가 선택한 상품 정보와 일치합니다.",
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    signals,
    narrative: {
      title: "명확한 위험 신호가 관찰되지 않음",
      visibleEvidence: "현재 사진에서 명확한 위험 신호는 발견되지 않았습니다.",
      reason: "명확한 위험 신호가 없다는 의미이며 정품 인증을 의미하지 않습니다.",
      userAction: null,
    },
  };
}

function match(caseId, similarity, imageIds, signalCodes) {
  return { caseId, similarity, imageIds, signalCodes };
}

test("empty reference matches return a fresh empty array", () => {
  const observations = [modelObservation("image-1")];
  const first = assembleAIReferenceMatches(
    payload(observations),
    [observation("image-1")],
  );
  const second = assembleAIReferenceMatches(
    payload(observations),
    [observation("image-1")],
  );

  assert.deepEqual(first, []);
  assert.notEqual(first, second);
});

test("high, medium, and low use exact fixed reasons in payload order", () => {
  const modelObservations = [
    modelObservation("image-1"),
    modelObservation("image-2"),
    modelObservation("image-3"),
  ];
  const matches = REFERENCE_SIMILARITY_VALUES.map((similarity, index) =>
    match(
      `case-${index}`,
      similarity,
      [`image-${index + 1}`],
      ["unexpected_visible_text"],
    )
  );
  const observations = modelObservations.map(({ imageId }, index) =>
    observation(imageId, "boxFront", [
      signal("unexpected_visible_text", [`case-${index}`]),
    ])
  );
  const result = assembleAIReferenceMatches(
    payload(modelObservations, matches),
    observations.reverse(),
  );

  assert.deepEqual(result.map(({ caseId }) => caseId), [
    "case-0",
    "case-1",
    "case-2",
  ]);
  assert.deepEqual(result.map(({ reason }) => reason), [
    REFERENCE_MATCH_REASON_TEMPLATES.high,
    REFERENCE_MATCH_REASON_TEMPLATES.medium,
    REFERENCE_MATCH_REASON_TEMPLATES.low,
  ]);
});

test("a direct case-image-signal connection passes", () => {
  const result = assembleAIReferenceMatches(
    payload(
      [modelObservation("image-1")],
      [match("case-1", "medium", ["image-1"], ["garbled_print"])],
    ),
    [observation("image-1", "boxFront", [
      signal("garbled_print", ["case-1"]),
    ])],
  );

  assert.equal(result.length, 1);
});

test("one direct connection among multiple selected images is sufficient", () => {
  const modelObservations = [
    modelObservation("image-1"),
    modelObservation("image-2"),
  ];
  const result = assembleAIReferenceMatches(
    payload(modelObservations, [
      match(
        "case-1",
        "high",
        ["image-1", "image-2"],
        ["unexpected_visible_text"],
      ),
    ]),
    [
      observation("image-2", "boxFront", [
        signal("unexpected_visible_text", ["case-1"]),
      ]),
      observation("image-1"),
    ],
  );

  assert.equal(result.length, 1);
});

test("merged signal reference IDs preserve a valid later case connection", () => {
  const result = assembleAIReferenceMatches(
    payload(
      [modelObservation("image-1")],
      [match(
        "case-2",
        "medium",
        ["image-1"],
        ["unexpected_visible_text"],
      )],
    ),
    [observation("image-1", "boxFront", [
      signal("unexpected_visible_text", ["case-1", "case-2"]),
    ])],
  );

  assert.equal(result.length, 1);
});

test("missing, wrong-case, and outside-match direct connections fail safely", () => {
  const modelObservations = [
    modelObservation("private-image-1"),
    modelObservation("private-image-2"),
  ];
  const source = payload(modelObservations, [
    match(
      "private-case",
      "medium",
      ["private-image-1"],
      ["unexpected_visible_text"],
    ),
  ]);
  const invalidObservations = [
    [
      observation("private-image-1", "boxFront", [
        signal("unexpected_visible_text", []),
      ]),
      observation("private-image-2"),
    ],
    [
      observation("private-image-1", "boxFront", [
        signal("unexpected_visible_text", ["different-case"]),
      ]),
      observation("private-image-2"),
    ],
    [
      observation("private-image-1"),
      observation("private-image-2", "boxFront", [
        signal("unexpected_visible_text", ["private-case"]),
      ]),
    ],
  ];

  for (const observations of invalidObservations) {
    assert.throws(
      () => assembleAIReferenceMatches(source, observations),
      (error) => {
        assert.equal(error.message, CONFIGURATION_ERROR);
        assert.doesNotMatch(error.message, /private|different|unexpected/);
        return true;
      },
    );
  }
});

test("server-derived and unregistered signal codes are rejected", () => {
  const invalidCodes = ["jan_mismatch", "unknown-secret-code"];
  for (const signalCode of invalidCodes) {
    assert.throws(
      () => assembleAIReferenceMatches(
        payload(
          [modelObservation("image-1")],
          [match("case-1", "high", ["image-1"], [signalCode])],
        ),
        [observation("image-1", "boxFront", [
          signal(signalCode, ["case-1"]),
        ])],
      ),
      (error) => {
        assert.equal(error.message, CONFIGURATION_ERROR);
        assert.doesNotMatch(error.message, /jan|unknown|secret/);
        return true;
      },
    );
  }
});

test("observations require an exact one-to-one image relationship", () => {
  const source = payload([
    modelObservation("private-a"),
    modelObservation("private-b"),
  ]);
  const invalidInputs = [
    [observation("private-a")],
    [observation("private-a"), observation("private-a")],
    [observation("private-a"), observation("unknown-private-value")],
  ];

  for (const observations of invalidInputs) {
    assert.throws(
      () => assembleAIReferenceMatches(source, observations),
      (error) => {
        assert.equal(error.message, RELATION_ERROR);
        assert.doesNotMatch(error.message, /private|unknown/);
        return true;
      },
    );
  }
});

test("empty and duplicate match fields plus duplicate case matches fail safely", () => {
  const modelObservations = [modelObservation("private-image")];
  const completed = [observation("private-image", "boxFront", [
    signal("unexpected_visible_text", ["private-case"]),
  ])];
  const invalidMatches = [
    [match("private-case", "high", [], ["unexpected_visible_text"])],
    [match("private-case", "high", ["private-image"], [])],
    [match(
      "private-case",
      "high",
      ["private-image", "private-image"],
      ["unexpected_visible_text"],
    )],
    [match(
      "private-case",
      "high",
      ["private-image"],
      ["unexpected_visible_text", "unexpected_visible_text"],
    )],
    [
      match(
        "private-case",
        "high",
        ["private-image"],
        ["unexpected_visible_text"],
      ),
      match(
        "private-case",
        "medium",
        ["private-image"],
        ["unexpected_visible_text"],
      ),
    ],
  ];

  for (const matches of invalidMatches) {
    assert.throws(
      () => assembleAIReferenceMatches(
        payload(modelObservations, matches),
        completed,
      ),
      (error) => {
        assert.equal(error.message, CONFIGURATION_ERROR);
        assert.doesNotMatch(error.message, /private|unexpected/);
        return true;
      },
    );
  }
});

test("output has exactly five fields, deep copies arrays, and stays deterministic", () => {
  const sourceMatch = match(
    "case-1",
    "low",
    ["image-1"],
    ["unexpected_visible_text"],
  );
  const sourcePayload = payload(
    [modelObservation("image-1")],
    [sourceMatch],
  );
  const completed = [observation("image-1", "boxFront", [
    signal("unexpected_visible_text", ["case-1"]),
  ])];
  const before = structuredClone({ sourcePayload, completed });

  const first = assembleAIReferenceMatches(sourcePayload, completed);
  const second = assembleAIReferenceMatches(sourcePayload, completed);

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first[0], sourceMatch);
  assert.notEqual(first[0].imageIds, sourceMatch.imageIds);
  assert.notEqual(first[0].signalCodes, sourceMatch.signalCodes);
  assert.deepEqual(Object.keys(first[0]), [
    "caseId",
    "similarity",
    "imageIds",
    "signalCodes",
    "reason",
  ]);
  for (const field of [
    "score",
    "confidence",
    "probability",
    "verdict",
    "evidenceStrength",
    "label",
    "assets",
    "observedValue",
  ]) {
    assert.equal(Object.hasOwn(first[0], field), false);
  }

  first[0].imageIds.push("changed-output");
  sourceMatch.signalCodes.push("changed-input");
  assert.deepEqual(sourceMatch.imageIds, ["image-1"]);
  assert.deepEqual(first[0].signalCodes, ["unexpected_visible_text"]);
  assert.deepEqual({ sourcePayload, completed }, {
    ...before,
    sourcePayload: {
      ...before.sourcePayload,
      referenceMatches: [{
        ...before.sourcePayload.referenceMatches[0],
        signalCodes: ["unexpected_visible_text", "changed-input"],
      }],
    },
  });
});

test("fixed reasons expose no identifiers, signal values, certainty, or probability language", () => {
  for (const similarity of REFERENCE_SIMILARITY_VALUES) {
    const reason = REFERENCE_MATCH_REASON_TEMPLATES[similarity];
    assert.equal(containsForbiddenCertaintyClaim(reason), false);
    assert.doesNotMatch(
      reason,
      /case-|image-|unexpected_visible_text|sensitive-observed-value|확률|confidence|정품입니다|가품입니다/i,
    );
  }
});

function requestImage(imageId) {
  return {
    imageId,
    evidenceKey: "boxFront",
    requirement: "required",
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function request(images, reviewedCases) {
  return {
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
    images,
    references: {
      officialProductReferences: [],
      reviewedCases: reviewedCases.map((caseId) => ({
        caseId,
        productId: "product-1",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [],
      })),
    },
    contractVersion: "contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00Z",
  };
}

function response(observations, referenceMatches) {
  return {
    analysisId: "analysis-1",
    observations,
    referenceMatches,
    modelExecution: {
      provider: "test",
      modelName: "test-model",
      modelVersion: null,
      promptVersion: null,
      knowledgeVersion: null,
      completedAt: "2026-07-25T00:01:00Z",
    },
    contractVersion: "contract-1",
  };
}

test("assembled high, medium, low, multi-image, and empty matches pass final validation", () => {
  const modelObservations = [
    modelObservation("image-1"),
    modelObservation("image-2"),
    modelObservation("image-3"),
  ];
  const completed = [
    observation("image-1", "boxFront", [
      signal("unexpected_visible_text", ["case-high"]),
    ]),
    observation("image-2", "boxFront", [
      signal("garbled_print", ["case-medium", "case-low"]),
    ]),
    observation("image-3"),
  ];
  const modelMatches = [
    match(
      "case-high",
      "high",
      ["image-1", "image-3"],
      ["unexpected_visible_text"],
    ),
    match(
      "case-medium",
      "medium",
      ["image-2"],
      ["garbled_print"],
    ),
    match(
      "case-low",
      "low",
      ["image-2", "image-3"],
      ["garbled_print"],
    ),
  ];
  const assembled = assembleAIReferenceMatches(
    payload(modelObservations, modelMatches),
    [...completed].reverse(),
  );
  const inputRequest = request(
    modelObservations.map(({ imageId }) => requestImage(imageId)),
    ["case-high", "case-medium", "case-low"],
  );

  const result = validateAIObservationResponse(
    response(completed, assembled),
    inputRequest,
  );
  assert.equal(result.success, true, JSON.stringify(result));

  const emptyResult = validateAIObservationResponse(
    response(completed, assembleAIReferenceMatches(
      payload(modelObservations),
      completed,
    )),
    inputRequest,
  );
  assert.equal(emptyResult.success, true, JSON.stringify(emptyResult));
});

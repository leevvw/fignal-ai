import assert from "node:assert/strict";
import test from "node:test";

import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  assembleAIImageObservations,
} from "../app/api/analyze/providers/ai-image-observation-assembler.ts";

const RELATION_ERROR =
  "AI image observation assembler input relationships are invalid.";

function observation(imageId, evidenceKey = "boxFront", overrides = {}) {
  return {
    imageId,
    evidenceKey,
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: "raw-number-must-not-be-used",
      observedProductName: "raw-name-must-not-be-used",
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

function signal(signalCode = "unexpected_visible_text", overrides = {}) {
  return {
    signalCode,
    severity: "weak",
    region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    observedValue: "observed",
    expectedValue: null,
    referenceIds: ["case-1"],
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

function narrative(imageId, overrides = {}) {
  return {
    imageId,
    identityReason: "고정 식별 이유",
    narrative: {
      title: "고정 제목",
      visibleEvidence: "고정 가시 근거",
      reason: "고정 판단 이유",
      userAction: null,
    },
    ...overrides,
  };
}

function inputs(observations) {
  return {
    assembledSignals: observations.map(({ imageId }) => assembled(imageId)),
    identityDecisions: observations.map(({ imageId }) => identity(imageId)),
    recaptureDecisions: observations.map(({ imageId }) => recapture(imageId)),
    statusDecisions: observations.map(({ imageId }) => status(imageId)),
    narratives: observations.map(({ imageId }) => narrative(imageId)),
  };
}

function assemble(observations, overrides = {}) {
  const values = { ...inputs(observations), ...overrides };
  return assembleAIImageObservations(
    payload(observations),
    values.assembledSignals,
    values.identityDecisions,
    values.recaptureDecisions,
    values.statusDecisions,
    values.narratives,
  );
}

test("assembles minimal match, concern, and unclear observations", () => {
  const observations = [
    observation("match", "facePaint"),
    observation("concern", "boxFront"),
    observation("unclear", "barcode", {
      quality: { readable: false, issues: ["blur"] },
      textIntegrity: "unclear",
    }),
  ];
  const result = assemble(observations, {
    assembledSignals: [
      assembled("match"),
      assembled("concern", [signal("product_number_mismatch", {
        severity: "clear",
        expectedValue: "803",
      })]),
      assembled("unclear"),
    ],
    identityDecisions: [
      identity("match", "match"),
      identity("concern", "mismatch", { observedProductNumber: "999" }),
      identity("unclear", "unclear"),
    ],
    recaptureDecisions: [
      recapture("match"),
      recapture("concern"),
      recapture("unclear", true),
    ],
    statusDecisions: [
      status("match", "match"),
      status("concern", "concern"),
      status("unclear", "unclear"),
    ],
    narratives: [
      narrative("match"),
      narrative("concern", {
        identityReason: "식별 정보가 충돌합니다.",
        narrative: {
          title: "추가 확인",
          visibleEvidence: "번호 충돌",
          reason: "확정할 수 없습니다.",
          userAction: "참조를 확인해 주세요.",
        },
      }),
      narrative("unclear", {
        narrative: {
          title: "확인 어려움",
          visibleEvidence: "품질 제한",
          reason: "판단을 보류했습니다.",
          userAction: "다시 촬영해 주세요.",
        },
      }),
    ],
  });

  assert.deepEqual(result.map(({ imageId, status }) => ({ imageId, status })), [
    { imageId: "match", status: "match" },
    { imageId: "concern", status: "concern" },
    { imageId: "unclear", status: "unclear" },
  ]);
});

test("each final field comes from its assigned source", () => {
  const input = observation("image-1", "boxBack", {
    quality: { readable: false, issues: ["glare", "cropped"] },
    textIntegrity: "garbled",
  });
  const result = assemble([input], {
    assembledSignals: [assembled("image-1", [signal()])],
    identityDecisions: [identity("image-1", "mismatch", {
      observedProductNumber: "selected-number",
      observedProductName: "selected-name",
    })],
    recaptureDecisions: [recapture("image-1", true)],
    statusDecisions: [status("image-1", "concern")],
    narratives: [narrative("image-1", {
      identityReason: "server identity reason",
      narrative: {
        title: "server title",
        visibleEvidence: "server evidence",
        reason: "server reason",
        userAction: "server action",
      },
    })],
  })[0];

  assert.deepEqual(result.quality, {
    readable: false,
    issues: ["glare", "cropped"],
    recaptureNeeded: true,
  });
  assert.deepEqual(result.identityCheck, {
    status: "mismatch",
    observedProductNumber: "selected-number",
    observedProductName: "selected-name",
    reason: "server identity reason",
  });
  assert.equal(result.status, "concern");
  assert.equal(result.textIntegrity, "garbled");
  assert.equal(result.signals[0].signalCode, "unexpected_visible_text");
  assert.deepEqual(result.narrative, {
    title: "server title",
    visibleEvidence: "server evidence",
    reason: "server reason",
    userAction: "server action",
  });
  assert.notEqual(result.identityCheck.observedProductNumber, input.identity.observedProductNumber);
});

test("payload order is preserved while all relationship arrays may be reordered", () => {
  const observations = [
    observation("first", "facePaint"),
    observation("second", "boxFront"),
  ];
  const result = assemble(observations, {
    assembledSignals: [assembled("second"), assembled("first")],
    identityDecisions: [identity("second"), identity("first")],
    recaptureDecisions: [recapture("second"), recapture("first")],
    statusDecisions: [status("second"), status("first")],
    narratives: [narrative("second"), narrative("first")],
  });

  assert.deepEqual(result.map(({ imageId }) => imageId), ["first", "second"]);
});

test("every nested object and array is deeply copied", () => {
  const observations = [
    observation("image-1", "boxFront", {
      quality: { readable: true, issues: ["none"] },
    }),
  ];
  const sourceSignal = signal();
  const sourceNarrative = narrative("image-1");
  const sourceInputs = inputs(observations);
  sourceInputs.assembledSignals = [assembled("image-1", [sourceSignal])];
  sourceInputs.narratives = [sourceNarrative];

  const result = assembleAIImageObservations(
    payload(observations),
    sourceInputs.assembledSignals,
    sourceInputs.identityDecisions,
    sourceInputs.recaptureDecisions,
    sourceInputs.statusDecisions,
    sourceInputs.narratives,
  );
  const output = result[0];

  assert.notEqual(result, observations);
  assert.notEqual(output, observations[0]);
  assert.notEqual(output.quality, observations[0].quality);
  assert.notEqual(output.quality.issues, observations[0].quality.issues);
  assert.notEqual(output.identityCheck, sourceInputs.identityDecisions[0]);
  assert.notEqual(output.signals, sourceInputs.assembledSignals[0].signals);
  assert.notEqual(output.signals[0], sourceSignal);
  assert.notEqual(output.signals[0].region, sourceSignal.region);
  assert.notEqual(output.signals[0].referenceIds, sourceSignal.referenceIds);
  assert.notEqual(output.narrative, sourceNarrative.narrative);

  output.quality.issues.push("blur");
  output.signals[0].region.x = 0.9;
  output.signals[0].referenceIds.push("case-2");
  output.narrative.title = "changed output";
  assert.deepEqual(observations[0].quality.issues, ["none"]);
  assert.equal(sourceSignal.region.x, 0.1);
  assert.deepEqual(sourceSignal.referenceIds, ["case-1"]);
  assert.equal(sourceNarrative.narrative.title, "고정 제목");

  observations[0].quality.issues.push("glare");
  sourceSignal.region.y = 0.8;
  sourceNarrative.narrative.reason = "changed input";
  assert.deepEqual(output.quality.issues, ["none", "blur"]);
  assert.equal(output.signals[0].region.y, 0.2);
  assert.equal(output.narrative.reason, "고정 판단 이유");
});

test("each of the five relationship arrays rejects length, duplicate, and unknown IDs safely", () => {
  const observations = [
    observation("private-a"),
    observation("private-b"),
  ];
  const valid = inputs(observations);
  const fieldFactories = {
    assembledSignals: (id) => assembled(id),
    identityDecisions: (id) => identity(id),
    recaptureDecisions: (id) => recapture(id),
    statusDecisions: (id) => status(id),
    narratives: (id) => narrative(id),
  };

  for (const [field, factory] of Object.entries(fieldFactories)) {
    const invalidLists = [
      [factory("private-a")],
      [factory("private-a"), factory("private-a")],
      [factory("private-a"), factory("unknown-private-value")],
    ];
    for (const invalid of invalidLists) {
      assert.throws(
        () => assembleAIImageObservations(
          payload(observations),
          field === "assembledSignals" ? invalid : valid.assembledSignals,
          field === "identityDecisions" ? invalid : valid.identityDecisions,
          field === "recaptureDecisions" ? invalid : valid.recaptureDecisions,
          field === "statusDecisions" ? invalid : valid.statusDecisions,
          field === "narratives" ? invalid : valid.narratives,
        ),
        (error) => {
          assert.equal(error.message, RELATION_ERROR);
          assert.doesNotMatch(error.message, /private|unknown/);
          return true;
        },
      );
    }
  }
});

test("output contains exactly the final eight fields and no raw or report fields", () => {
  const result = assemble([observation("image-1")])[0];

  assert.deepEqual(Object.keys(result), [
    "imageId",
    "evidenceKey",
    "status",
    "quality",
    "identityCheck",
    "textIntegrity",
    "signals",
    "narrative",
  ]);
  for (const field of [
    "textReadings",
    "identity",
    "recoverableIssues",
    "ambiguities",
    "modelExecution",
    "verdict",
    "confidence",
    "summary",
    "referenceMatches",
  ]) {
    assert.equal(Object.hasOwn(result, field), false);
  }
});

test("signal order is preserved without revalidation or merging", () => {
  const orderedSignals = [
    signal("unexpected_visible_text"),
    signal("product_number_mismatch", { severity: "clear" }),
    signal("cross_image_barcode_conflict", { severity: "clear" }),
  ];
  const result = assemble([observation("image-1")], {
    assembledSignals: [assembled("image-1", orderedSignals)],
  })[0];

  assert.deepEqual(
    result.signals.map(({ signalCode }) => signalCode),
    orderedSignals.map(({ signalCode }) => signalCode),
  );
});

test("output is complete, unique, deterministic, and leaves inputs unchanged", () => {
  const observations = [
    observation("second", "facePaint"),
    observation("first", "boxFront"),
  ];
  const sourceInputs = inputs(observations);
  const inputPayload = payload(observations);
  const before = structuredClone({ inputPayload, sourceInputs });

  const first = assembleAIImageObservations(
    inputPayload,
    sourceInputs.assembledSignals,
    sourceInputs.identityDecisions,
    sourceInputs.recaptureDecisions,
    sourceInputs.statusDecisions,
    sourceInputs.narratives,
  );
  const second = assembleAIImageObservations(
    inputPayload,
    sourceInputs.assembledSignals,
    sourceInputs.identityDecisions,
    sourceInputs.recaptureDecisions,
    sourceInputs.statusDecisions,
    sourceInputs.narratives,
  );

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.equal(first.length, observations.length);
  assert.equal(new Set(first.map(({ imageId }) => imageId)).size, first.length);
  assert.deepEqual({ inputPayload, sourceInputs }, before);
});

function requestImage(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    requirement: ["figureFull", "accessories", "purchaseProof"].includes(evidenceKey)
      ? "optional"
      : "required",
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function request(images) {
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
      reviewedCases: [],
    },
    contractVersion: "contract-1",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00Z",
  };
}

function response(observations) {
  return {
    analysisId: "analysis-1",
    observations,
    referenceMatches: [],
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

test("assembled match, clear concern, mismatch concern, garbled concern, and recapture unclear pass final validation", () => {
  const observations = [
    observation("match", "facePaint"),
    observation("clear", "boxFront"),
    observation("mismatch", "boxBack"),
    observation("garbled", "baseMark", { textIntegrity: "garbled" }),
    observation("recapture", "barcode", {
      quality: { readable: false, issues: ["blur"] },
      textIntegrity: "unclear",
    }),
  ];
  const assembledObservations = assemble(observations, {
    assembledSignals: [
      assembled("match"),
      assembled("clear", [signal("product_number_mismatch", {
        severity: "clear",
        observedValue: "999",
        expectedValue: "803",
        referenceIds: [],
      })]),
      assembled("mismatch"),
      assembled("garbled"),
      assembled("recapture"),
    ],
    identityDecisions: [
      identity("match", "match"),
      identity("clear", "match"),
      identity("mismatch", "mismatch"),
      identity("garbled", "unclear"),
      identity("recapture", "unclear"),
    ],
    recaptureDecisions: [
      recapture("match"),
      recapture("clear"),
      recapture("mismatch"),
      recapture("garbled"),
      recapture("recapture", true),
    ],
    statusDecisions: [
      status("match", "match"),
      status("clear", "concern"),
      status("mismatch", "concern"),
      status("garbled", "concern"),
      status("recapture", "unclear"),
    ],
    narratives: [
      narrative("match", {
        identityReason: "현재 사진의 식별 정보가 일치합니다.",
        narrative: {
          title: "명확한 위험 신호가 관찰되지 않음",
          visibleEvidence: "명확한 위험 신호는 발견되지 않았습니다.",
          reason: "명확한 위험 신호가 없다는 의미이며 정품 인증을 의미하지 않습니다.",
          userAction: null,
        },
      }),
      narrative("clear", {
        identityReason: "현재 사진의 식별 정보가 일치합니다.",
        narrative: {
          title: "추가 확인이 필요한 특징이 관찰됨",
          visibleEvidence: "제품 번호가 등록 정보와 일치하지 않습니다.",
          reason: "이 항목만으로 정품 또는 가품을 확정할 수 없습니다.",
          userAction: "참조 자료를 확인해 주세요.",
        },
      }),
      narrative("mismatch", {
        identityReason: "현재 사진의 식별 정보가 일치하지 않습니다.",
        narrative: {
          title: "추가 확인이 필요한 특징이 관찰됨",
          visibleEvidence: "제품 식별 정보가 충돌합니다.",
          reason: "이 항목만으로 정품 또는 가품을 확정할 수 없습니다.",
          userAction: "참조 자료를 확인해 주세요.",
        },
      }),
      narrative("garbled", {
        identityReason: "제품 식별 정보를 충분히 확인하기 어렵습니다.",
        narrative: {
          title: "추가 확인이 필요한 특징이 관찰됨",
          visibleEvidence: "문자 영역을 일관되게 판독하지 못했습니다.",
          reason: "이 항목만으로 정품 또는 가품을 확정할 수 없습니다.",
          userAction: "다른 사진과 함께 확인해 주세요.",
        },
      }),
      narrative("recapture", {
        identityReason: "제품 식별 정보를 충분히 확인하기 어렵습니다.",
        narrative: {
          title: "현재 사진으로는 충분히 확인하기 어려움",
          visibleEvidence: "사진 품질로 세부 정보를 확인하기 어렵습니다.",
          reason: "사진 품질 또는 식별 정보가 충분하지 않아 판단을 보류했습니다.",
          userAction: "바코드를 다시 촬영해 주세요.",
        },
      }),
    ],
  });
  const inputRequest = request(
    observations.map(({ imageId, evidenceKey }) =>
      requestImage(imageId, evidenceKey)
    ),
  );

  const result = validateAIObservationResponse(
    response(assembledObservations),
    inputRequest,
  );
  assert.equal(result.success, true, JSON.stringify(result));
});

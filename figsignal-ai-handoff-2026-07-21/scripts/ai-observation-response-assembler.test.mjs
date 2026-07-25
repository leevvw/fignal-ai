import assert from "node:assert/strict";
import test from "node:test";

import {
  validateAIObservationResponse,
} from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  assembleAIObservationResponse,
} from "../app/api/analyze/providers/ai-observation-response-assembler.ts";
import {
  AIProviderError,
} from "../app/api/analyze/providers/ai-provider.ts";

function image(imageId, evidenceKey) {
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

function request(images = [image("image-1", "facePaint")], reviewedCases = []) {
  return {
    analysisId: "analysis-server-owned",
    specimenId: null,
    product: {
      productId: "product-1",
      nendoroidNumber: "2069",
      name: "Nendoroid Hitori Gotoh",
      localizedNames: { ko: "넨도로이드 고토 히토리" },
      characterName: "고토 히토리",
      seriesName: null,
      manufacturer: "Good Smile Company",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [],
      reviewedCases,
    },
    contractVersion: "response-contract-server-owned",
    policyVersion: "policy-must-not-be-copied",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

function observation(
  imageId,
  evidenceKey = "facePaint",
  status = "match",
  overrides = {},
) {
  const textIntegrity = ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
    ? "not_applicable"
    : "coherent";
  return {
    imageId,
    evidenceKey,
    status,
    quality: {
      readable: true,
      issues: ["none"],
      recaptureNeeded: false,
    },
    identityCheck: {
      status: "match",
      observedProductNumber: null,
      observedProductName: null,
      reason: "사진에서 선택 상품과 충돌하는 식별 정보가 관찰되지 않았습니다.",
    },
    textIntegrity,
    signals: [],
    narrative: {
      title: "명확한 위험 신호가 관찰되지 않음",
      visibleEvidence: "현재 사진에서 명확한 위험 신호는 발견되지 않았습니다.",
      reason: "명확한 위험 신호가 없다는 의미이며 정품 인증을 의미하지 않습니다.",
      userAction: null,
    },
    ...overrides,
  };
}

function clearSignal(caseId = null) {
  return {
    signalCode: "product_number_mismatch",
    severity: "clear",
    region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    observedValue: "2068",
    expectedValue: "2069",
    referenceIds: caseId ? [caseId] : [],
    modelScore: null,
  };
}

function modelExecution(overrides = {}) {
  return {
    provider: "google",
    modelName: "gemini-test",
    modelVersion: null,
    promptVersion: "prompt-3",
    knowledgeVersion: null,
    completedAt: "2026-07-25T01:02:03.000Z",
    ...overrides,
  };
}

function reviewedCase(caseId = "case-1") {
  return {
    caseId,
    productId: "product-1",
    edition: null,
    evidenceStrength: "expert_reviewed",
    label: "comparison",
    observations: [],
    assets: [],
  };
}

function referenceMatch(caseId = "case-1", imageIds = ["image-1"]) {
  return {
    caseId,
    similarity: "medium",
    imageIds,
    signalCodes: ["unexpected_visible_text"],
    reason: "연결된 관찰 특징 사이에 일부 유사성이 있습니다.",
  };
}

test("server-owned metadata and exact top-level fields are assembled", () => {
  const inputRequest = request();
  const execution = modelExecution({
    apiKey: "must-not-leak",
    tokenUsage: 99,
    cost: 12,
    rawResponse: "must-not-leak",
    httpStatus: 200,
    transportMetadata: { secret: true },
  });

  const result = assembleAIObservationResponse(
    inputRequest,
    [observation("image-1")],
    [],
    execution,
  );

  assert.deepEqual(Object.keys(result), [
    "analysisId",
    "observations",
    "referenceMatches",
    "modelExecution",
    "contractVersion",
  ]);
  assert.equal(result.analysisId, inputRequest.analysisId);
  assert.equal(result.contractVersion, inputRequest.contractVersion);
  assert.deepEqual(Object.keys(result.modelExecution), [
    "provider",
    "modelName",
    "modelVersion",
    "promptVersion",
    "knowledgeVersion",
    "completedAt",
  ]);
  for (const forbidden of [
    "policyVersion",
    "requestedAt",
    "specimenId",
    "verdict",
    "confidence",
    "probability",
    "summary",
    "recoverableIssues",
    "fatalIssues",
    "rawPayload",
    "promptText",
    "tokenUsage",
    "cost",
  ]) {
    assert.equal(forbidden in result, false);
  }
  assert.equal("apiKey" in result.modelExecution, false);
  assert.equal("rawResponse" in result.modelExecution, false);
  assert.equal("httpStatus" in result.modelExecution, false);
  assert.equal("transportMetadata" in result.modelExecution, false);
});

test("all observation, signal, match, and execution containers are deeply copied", () => {
  const sourceSignal = {
    signalCode: "unexpected_visible_text",
    severity: "weak",
    region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    observedValue: "관찰값",
    expectedValue: null,
    referenceIds: ["case-1"],
    modelScore: null,
  };
  const sourceObservation = observation("image-1", "boxFront", "match", {
    signals: [sourceSignal],
  });
  const sourceMatch = referenceMatch();
  const sourceExecution = modelExecution();
  const result = assembleAIObservationResponse(
    request([image("image-1", "boxFront")], [reviewedCase()]),
    [sourceObservation],
    [sourceMatch],
    sourceExecution,
  );

  assert.notEqual(result.observations, [sourceObservation]);
  assert.notEqual(result.observations[0], sourceObservation);
  assert.notEqual(result.observations[0].quality, sourceObservation.quality);
  assert.notEqual(result.observations[0].quality.issues, sourceObservation.quality.issues);
  assert.notEqual(result.observations[0].identityCheck, sourceObservation.identityCheck);
  assert.notEqual(result.observations[0].signals, sourceObservation.signals);
  assert.notEqual(result.observations[0].signals[0], sourceSignal);
  assert.notEqual(result.observations[0].signals[0].region, sourceSignal.region);
  assert.notEqual(result.observations[0].signals[0].referenceIds, sourceSignal.referenceIds);
  assert.notEqual(result.observations[0].narrative, sourceObservation.narrative);
  assert.notEqual(result.referenceMatches[0], sourceMatch);
  assert.notEqual(result.referenceMatches[0].imageIds, sourceMatch.imageIds);
  assert.notEqual(result.referenceMatches[0].signalCodes, sourceMatch.signalCodes);
  assert.notEqual(result.modelExecution, sourceExecution);

  result.observations[0].quality.issues[0] = "blur";
  result.observations[0].signals[0].region.x = 0.9;
  result.observations[0].signals[0].referenceIds[0] = "changed";
  result.referenceMatches[0].imageIds[0] = "changed";
  result.modelExecution.provider = "changed";
  assert.deepEqual(sourceObservation.quality.issues, ["none"]);
  assert.equal(sourceSignal.region.x, 0.1);
  assert.deepEqual(sourceSignal.referenceIds, ["case-1"]);
  assert.deepEqual(sourceMatch.imageIds, ["image-1"]);
  assert.equal(sourceExecution.provider, "google");

  sourceObservation.identityCheck.reason = "source changed";
  sourceObservation.narrative.title = "source changed";
  sourceMatch.signalCodes[0] = "source changed";
  sourceExecution.modelName = "source changed";
  assert.notEqual(result.observations[0].identityCheck.reason, "source changed");
  assert.notEqual(result.observations[0].narrative.title, "source changed");
  assert.notEqual(result.referenceMatches[0].signalCodes[0], "source changed");
  assert.notEqual(result.modelExecution.modelName, "source changed");
});

test("order is preserved, values are deterministic, and every call returns fresh containers", () => {
  const inputRequest = request([
    image("image-1", "facePaint"),
    image("image-2", "boxBack"),
  ]);
  const observations = [
    observation("image-2", "boxBack"),
    observation("image-1", "facePaint"),
  ];
  const first = assembleAIObservationResponse(
    inputRequest,
    observations,
    [],
    modelExecution(),
  );
  const second = assembleAIObservationResponse(
    inputRequest,
    observations,
    [],
    modelExecution(),
  );

  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.observations, second.observations);
  assert.notEqual(first.referenceMatches, second.referenceMatches);
  assert.notEqual(first.modelExecution, second.modelExecution);
  assert.deepEqual(first.observations.map(({ imageId }) => imageId), [
    "image-2",
    "image-1",
  ]);
});

test("valid match, concern, and unclear observations pass the final validator", () => {
  const images = [
    image("match-image", "facePaint"),
    image("concern-image", "boxFront"),
    image("unclear-image", "barcode"),
  ];
  const observations = [
    observation("match-image", "facePaint"),
    observation("concern-image", "boxFront", "concern", {
      identityCheck: {
        status: "mismatch",
        observedProductNumber: "2068",
        observedProductName: null,
        reason: "관찰된 제품 번호가 요청의 제품 번호와 일치하지 않습니다.",
      },
      signals: [clearSignal()],
      narrative: {
        title: "추가 확인이 필요한 특징이 관찰됨",
        visibleEvidence: "관찰된 제품 번호가 요청 정보와 다릅니다.",
        reason: "식별 정보 충돌을 추가로 확인해야 합니다.",
        userAction: "제품 선택과 사진을 다시 확인해 주세요.",
      },
    }),
    observation("unclear-image", "barcode", "unclear", {
      quality: {
        readable: false,
        issues: ["blur"],
        recaptureNeeded: true,
      },
      identityCheck: {
        status: "unclear",
        observedProductNumber: null,
        observedProductName: null,
        reason: "현재 사진에서는 제품 식별 정보를 읽기 어렵습니다.",
      },
      textIntegrity: "unclear",
      narrative: {
        title: "현재 사진으로는 충분히 확인하기 어려움",
        visibleEvidence: "사진이 흐려 문자 정보를 읽기 어렵습니다.",
        reason: "사진 품질 제한으로 관찰을 보류했습니다.",
        userAction: "바코드가 선명하게 보이도록 다시 촬영해 주세요.",
      },
    }),
  ];
  const inputRequest = request(images);
  const result = validateAIObservationResponse(
    assembleAIObservationResponse(
      inputRequest,
      observations,
      [],
      modelExecution(),
    ),
    inputRequest,
  );

  assert.equal(result.success, true);
});

test("reference match and multiple images pass the final validator", () => {
  const images = [
    image("image-1", "boxFront"),
    image("image-2", "boxBack"),
  ];
  const cases = [reviewedCase()];
  const inputRequest = request(images, cases);
  const observations = [
    observation("image-1", "boxFront", "match", {
      signals: [{
        signalCode: "unexpected_visible_text",
        severity: "weak",
        region: null,
        observedValue: "관찰된 문자",
        expectedValue: null,
        referenceIds: ["case-1"],
        modelScore: null,
      }],
    }),
    observation("image-2", "boxBack"),
  ];
  const response = assembleAIObservationResponse(
    inputRequest,
    observations,
    [referenceMatch("case-1", ["image-1"])],
    modelExecution(),
  );

  assert.equal(validateAIObservationResponse(response, inputRequest).success, true);
});

test("invalid execution metadata is copied unchanged and rejected only by the validator", () => {
  for (const execution of [
    modelExecution({ completedAt: "not-a-datetime" }),
    modelExecution({ provider: "" }),
    modelExecution({ modelName: "" }),
  ]) {
    const inputRequest = request();
    let response;
    assert.doesNotThrow(() => {
      response = assembleAIObservationResponse(
        inputRequest,
        [observation("image-1")],
        [],
        execution,
      );
    });
    const result = validateAIObservationResponse(response, inputRequest);
    assert.equal(result.success, false);
    assert.equal(response.modelExecution.completedAt, execution.completedAt);
    assert.equal(response.modelExecution.provider, execution.provider);
    assert.equal(response.modelExecution.modelName, execution.modelName);
  }
});

test("assembler does not create AIProviderError or diagnostics", () => {
  const inputRequest = request();
  const invalidExecution = modelExecution({ provider: "" });
  let response;
  try {
    response = assembleAIObservationResponse(
      inputRequest,
      [observation("image-1")],
      [],
      invalidExecution,
    );
  } catch (error) {
    assert.equal(error instanceof AIProviderError, false);
    throw error;
  }
  assert.equal("diagnostic" in response, false);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  orchestrateAIObservationResponse,
} from "../app/api/analyze/providers/ai-observation-orchestrator.ts";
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

function request(images, options = {}) {
  return {
    analysisId: "analysis-1",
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
      janCode: options.janCode ?? null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [],
      reviewedCases: options.reviewedCases ?? [],
    },
    contractVersion: "raw-v1-contract",
    policyVersion: "policy-1",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

function rawObservation(imageId, evidenceKey, overrides = {}) {
  return {
    imageId,
    evidenceKey,
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: "Nendoroid Hitori Gotoh",
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    textReadings: [],
    signals: [],
    ...overrides,
  };
}

function payload(observations, referenceMatches = []) {
  return { observations, referenceMatches };
}

function reading(kind, value, completeness = "complete", region = null) {
  return { kind, value, completeness, region };
}

function signal(signalCode, overrides = {}) {
  return {
    signalCode,
    severity: "weak",
    region: null,
    observedValue: "관찰된 특징",
    expectedValue: null,
    referenceIds: [],
    ...overrides,
  };
}

function execution(overrides = {}) {
  return {
    provider: "test-provider",
    modelName: "test-model",
    modelVersion: null,
    promptVersion: "raw-v1-prompt",
    knowledgeVersion: null,
    completedAt: "2026-07-25T01:00:00.000Z",
    ...overrides,
  };
}

function run(observations, options = {}) {
  const images = observations.map(({ imageId, evidenceKey }) =>
    image(imageId, evidenceKey)
  );
  const inputRequest = request(images, options);
  return orchestrateAIObservationResponse(
    payload(observations, options.referenceMatches ?? []),
    inputRequest,
    options.execution ?? execution(),
  );
}

test("minimal match payload completes the whole pipeline", () => {
  const result = run([rawObservation("image-1", "facePaint")]);
  assert.equal(result.response.observations[0].status, "match");
  assert.deepEqual(result.recoverableIssues, []);
  assert.deepEqual(result.response.referenceMatches, []);
});

test("metadata and identity mismatch become a concern", () => {
  const result = run([
    rawObservation("image-1", "boxFront", {
      textReadings: [reading("product_number", "2068")],
    }),
  ]);
  const observation = result.response.observations[0];
  assert.equal(observation.status, "concern");
  assert.equal(observation.identityCheck.status, "mismatch");
  assert.equal(observation.signals.some(({ signalCode, severity }) =>
    signalCode === "product_number_mismatch" && severity === "clear"
  ), true);
});

test("garbled text, recapture quality, and OCR ambiguity follow server policies", () => {
  const garbled = run([
    rawObservation("garbled", "boxBack", { textIntegrity: "garbled" }),
  ]);
  assert.equal(garbled.response.observations[0].status, "concern");

  const quality = run([
    rawObservation("quality", "figureFull", {
      quality: { readable: false, issues: ["blur"] },
    }),
  ]);
  assert.equal(quality.response.observations[0].status, "unclear");
  assert.equal(quality.response.observations[0].quality.recaptureNeeded, true);

  const ambiguity = run([
    rawObservation("ambiguity", "boxFront", {
      identity: { observedProductNumber: null, observedProductName: null },
      textReadings: [
        reading("product_number", "2069"),
        reading("product_number", "2068"),
      ],
    }),
  ]);
  assert.equal(ambiguity.response.observations[0].status, "unclear");
  assert.equal(ambiguity.response.observations[0].signals.length, 0);
});

test("barcode task fitness requires one unique complete JAN and produces a concrete recapture action", () => {
  const missing = run([
    rawObservation("barcode", "barcode", {
      identity: {
        observedProductNumber: null,
        observedProductName: null,
      },
    }),
  ]);
  const observation = missing.response.observations[0];
  assert.equal(observation.status, "unclear");
  assert.equal(observation.quality.recaptureNeeded, true);
  assert.equal(
    observation.narrative.userAction,
    "바코드와 아래 숫자 전체가 수평으로 선명하게 보이도록 다시 촬영해 주세요.",
  );

  const sanitizedAway = run([
    rawObservation("barcode", "barcode", {
      identity: {
        observedProductNumber: null,
        observedProductName: null,
      },
      textReadings: [reading("jan_code", "not-a-jan")],
    }),
  ]);
  assert.equal(sanitizedAway.recoverableIssues.length > 0, true);
  assert.equal(
    sanitizedAway.response.observations[0].quality.recaptureNeeded,
    true,
  );
  assert.equal(sanitizedAway.response.observations[0].status, "unclear");

  const mismatch = run([
    rawObservation("barcode", "barcode", {
      textReadings: [reading("jan_code", "2222222222222")],
    }),
  ], { janCode: "1111111111111" });
  const mismatchObservation = mismatch.response.observations[0];
  assert.equal(mismatchObservation.status, "concern");
  assert.equal(mismatchObservation.quality.recaptureNeeded, false);
  assert.equal(mismatchObservation.signals.some(({ signalCode }) =>
    signalCode === "jan_mismatch"
  ), true);
});

test("cross-image barcode conflict creates clear signals", () => {
  const result = run([
    rawObservation("box-back", "boxBack", {
      textReadings: [reading("jan_code", "1111111111111")],
    }),
    rawObservation("barcode", "barcode", {
      textReadings: [reading("jan_code", "2222222222222")],
    }),
  ]);
  assert.deepEqual(
    result.response.observations.map(({ status }) => status),
    ["concern", "concern"],
  );
  assert.equal(result.response.observations.every(({ signals }) =>
    signals.some(({ signalCode }) =>
      signalCode === "cross_image_barcode_conflict"
    )
  ), true);
});

test("model-candidate weak signal and reference match survive safely", () => {
  const result = run([
    rawObservation("image-1", "facePaint", {
      signals: [signal("paint_boundary_irregularity", {
        referenceIds: ["case-1"],
      })],
    }),
  ], {
    reviewedCases: [reviewedCase()],
    referenceMatches: [{
      caseId: "case-1",
      similarity: "medium",
      imageIds: ["image-1"],
      signalCodes: ["paint_boundary_irregularity"],
    }],
  });
  assert.equal(result.response.observations[0].status, "match");
  assert.equal(result.response.observations[0].signals[0].severity, "weak");
  assert.equal(result.response.referenceMatches.length, 1);
  assert.equal(
    result.response.observations[0].narrative.userAction,
    "관찰된 특징을 다른 사진이나 신뢰할 수 있는 참조 자료와 함께 확인해 주세요.",
  );
});

test("Prompt-3 baseline-shaped base mark candidate stays match without copying observedValue", () => {
  const observedValue = "MOCK TEST DATA";
  const result = run([
    rawObservation("base-mark", "baseMark", {
      identity: {
        observedProductNumber: "2069",
        observedProductName: null,
      },
      textReadings: [reading("product_number", "2069")],
      signals: [signal("unexpected_visible_text", {
        severity: "info",
        observedValue,
      })],
    }),
  ]);
  const observation = result.response.observations[0];

  assert.equal(observation.status, "match");
  assert.equal(observation.signals[0].observedValue, observedValue);
  assert.equal(observation.narrative.userAction, 
    "관찰된 특징을 다른 사진이나 신뢰할 수 있는 참조 자료와 함께 확인해 주세요.");
  assert.equal(JSON.stringify(observation.narrative).includes(observedValue), false);
});

test("recoverable candidates are removed or downgraded without failing", () => {
  const result = run([
    rawObservation("image-1", "facePaint", {
      textReadings: [reading("unknown_kind", "unsafe reading")],
      signals: [
        signal("unknown_signal"),
        signal("jan_mismatch"),
        signal("paint_boundary_irregularity", {
          expectedValue: "must be removed",
        }),
      ],
    }),
  ]);
  const output = result.response.observations[0];
  assert.equal(result.recoverableIssues.length >= 3, true);
  assert.equal(result.recoverableIssues.every((issue) =>
    Object.keys(issue).join(",") === "path,code"
  ), true);
  assert.equal("recoverableIssues" in result.response, false);
  assert.deepEqual(output.signals.map(({ signalCode }) => signalCode), [
    "paint_boundary_irregularity",
  ]);
  assert.equal(output.signals[0].expectedValue, null);
  assert.equal(output.status, "match");
});

test("fatal structural failures produce payload_validation diagnostics", () => {
  const inputRequest = request([
    image("image-1", "facePaint"),
    image("image-2", "boxFront"),
  ]);
  const invalidPayloads = [
    payload([rawObservation("image-1", "facePaint")]),
    payload([
      rawObservation("image-1", "facePaint"),
      rawObservation("image-1", "boxFront"),
    ]),
    payload([
      rawObservation("image-1", "boxFront"),
      rawObservation("image-2", "boxFront"),
    ]),
    payload([
      rawObservation("image-1", "facePaint", {
        signals: [signal("paint_boundary_irregularity", {
          region: { x: 0.9, y: 0, width: 0.2, height: 0.5 },
        })],
      }),
      rawObservation("image-2", "boxFront"),
    ]),
    {
      observations: [
        { ...rawObservation("image-1", "facePaint"), unknownSecret: "secret" },
        rawObservation("image-2", "boxFront"),
      ],
      referenceMatches: [],
    },
  ];

  for (const invalid of invalidPayloads) {
    assert.throws(
      () => orchestrateAIObservationResponse(
        invalid,
        inputRequest,
        execution(),
      ),
      (error) => {
        assert.equal(error instanceof AIProviderError, true);
        assert.equal(error.code, "invalid_response");
        assert.equal(error.diagnostic.stage, "payload_validation");
        assert.equal(error.diagnostic.issues.length > 0, true);
        assert.equal(error.diagnostic.issues.every((issue) =>
          Object.keys(issue).join(",") === "path,code"
        ), true);
        const serialized = JSON.stringify(error);
        assert.equal(serialized.includes("cause"), false);
        assert.equal(serialized.includes("diagnostic"), false);
        assert.equal(serialized.includes("unknownSecret"), false);
        return true;
      },
    );
  }
});

test("bad model execution fails at response_validation safely", () => {
  const secret = "SECRET-MODEL-METADATA";
  assert.throws(
    () => run([rawObservation("image-1", "facePaint")], {
      execution: execution({ provider: ` ${secret} `, completedAt: "invalid" }),
    }),
    (error) => {
      assert.equal(error instanceof AIProviderError, true);
      assert.equal(error.code, "invalid_response");
      assert.equal(error.message, "Provider response failed final contract validation.");
      assert.equal(error.diagnostic.stage, "response_validation");
      assert.equal(error.diagnostic.issues.every((issue) =>
        Object.keys(issue).join(",") === "path,code"
      ), true);
      assert.equal(JSON.stringify(error).includes(secret), false);
      return true;
    },
  );
});

test("unexpected processing errors become fixed internal_error", () => {
  const secret = "SECRET-INTERNAL-VALUE";
  const maliciousExecution = {
    ...execution(),
    get provider() {
      throw new Error(`${secret}\nstack-like-value`);
    },
  };
  assert.throws(
    () => run([rawObservation("image-1", "facePaint")], {
      execution: maliciousExecution,
    }),
    (error) => {
      assert.equal(error instanceof AIProviderError, true);
      assert.equal(error.code, "internal_error");
      assert.equal(error.message, "Observation processing failed.");
      assert.equal(error.diagnostic, undefined);
      assert.equal(JSON.stringify(error).includes(secret), false);
      assert.equal(error.message.includes(secret), false);
      return true;
    },
  );
});

test("final validator normalized response is returned", () => {
  const result = run([rawObservation("image-1", "facePaint")], {
    execution: execution({
      provider: "  test-provider  ",
      modelName: "  test-model  ",
      promptVersion: "  raw-v1-prompt  ",
    }),
  });
  assert.equal(result.response.modelExecution.provider, "test-provider");
  assert.equal(result.response.modelExecution.modelName, "test-model");
  assert.equal(result.response.modelExecution.promptVersion, "raw-v1-prompt");
});

test("inputs stay immutable and outputs are deterministic fresh values", () => {
  const raw = payload([rawObservation("image-1", "facePaint")]);
  const inputRequest = request([image("image-1", "facePaint")]);
  const modelExecution = execution();
  const before = structuredClone({ raw, inputRequest, modelExecution });
  const first = orchestrateAIObservationResponse(raw, inputRequest, modelExecution);
  const second = orchestrateAIObservationResponse(raw, inputRequest, modelExecution);

  assert.deepEqual({ raw, inputRequest, modelExecution }, before);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.response, second.response);
  assert.equal("verdict" in first.response, false);
  assert.equal("confidence" in first.response, false);
  assert.equal("summary" in first.response, false);
  const serialized = JSON.stringify(first);
  for (const forbidden of ["API_KEY", "Base64", "/Users/", "rawPayload", "stack"]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

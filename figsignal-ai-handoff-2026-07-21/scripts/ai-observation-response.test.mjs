import assert from "node:assert/strict";
import test from "node:test";

import { validateAIObservationResponse } from "../app/api/analyze/contracts/ai-observation-response-validator.ts";

function requestImage(imageId, evidenceKey) {
  return {
    imageId,
    evidenceKey,
    requirement: ["boxFront", "boxBack", "barcode", "baseMark", "facePaint"].includes(evidenceKey) ? "required" : "optional",
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId: `asset-${imageId}` },
  };
}

function request(images = [requestImage("image-1", "boxFront")]) {
  return {
    analysisId: "analysis-1",
    specimenId: null,
    product: {
      productId: "nendoroid-803",
      nendoroidNumber: "803",
      name: "Nendoroid Conan Edogawa",
      localizedNames: {},
      characterName: "Conan Edogawa",
      seriesName: null,
      manufacturer: "Good Smile Company",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images,
    references: {
      officialProductReferences: [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: null,
        imageRole: "productOverview",
        edition: null,
        asset: null,
        observations: [],
      }],
      reviewedCases: [{
        caseId: "case-1",
        productId: "nendoroid-803",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [],
        assets: [],
      }],
    },
    contractVersion: "3.0",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T09:00:00+09:00",
  };
}

function signal(overrides = {}) {
  return {
    signalCode: "missing-logo",
    severity: "clear",
    region: null,
    observedValue: null,
    expectedValue: null,
    referenceIds: [],
    modelScore: null,
    ...overrides,
  };
}

function observation(imageId = "image-1", evidenceKey = "boxFront", overrides = {}) {
  return {
    imageId,
    evidenceKey,
    status: "match",
    quality: { readable: true, issues: ["none"], recaptureNeeded: false },
    identityCheck: {
      status: "match",
      observedProductNumber: null,
      observedProductName: null,
      reason: "No identity conflict is visible.",
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey) ? "not_applicable" : "coherent",
    signals: [],
    narrative: {
      title: "Visible inspection",
      visibleEvidence: "The requested area is visible.",
      reason: "No clear risk signal is visible.",
      userAction: null,
    },
    ...overrides,
  };
}

function response(observations = [observation()]) {
  return {
    analysisId: "analysis-1",
    observations,
    referenceMatches: [],
    modelExecution: {
      provider: "google",
      modelName: "gemini-test",
      modelVersion: null,
      promptVersion: null,
      knowledgeVersion: null,
      completedAt: "2026-07-22T09:30:00+09:00",
    },
    contractVersion: "3.0",
  };
}

function issue(result, path, code) {
  assert.equal(result.success, false);
  assert.ok(result.issues.some((item) => item.path === path && item.code === code), `${path} should have ${code}`);
}

test("minimal response accepts null region, model score, and model execution versions", () => {
  const result = validateAIObservationResponse(response(), request());
  assert.equal(result.success, true);
  assert.equal(result.data.observations[0].signals.length, 0);
  assert.equal(result.data.modelExecution.modelVersion, null);
});

test("model execution accepts the UTC Z timezone form", () => {
  const output = response();
  output.modelExecution.completedAt = "2026-07-22T00:30:00Z";
  assert.equal(validateAIObservationResponse(output, request()).success, true);
});

test("observation order may differ from request order", () => {
  const input = request([requestImage("image-1", "boxFront"), requestImage("image-2", "facePaint")]);
  const output = response([observation("image-2", "facePaint"), observation("image-1", "boxFront")]);
  assert.equal(validateAIObservationResponse(output, input).success, true);
});

test("response strings are trimmed while internal spaces remain", () => {
  const output = response();
  output.analysisId = " analysis-1 ";
  output.observations[0].imageId = " image-1 ";
  output.observations[0].narrative.title = "  Box front inspection  ";
  output.modelExecution.provider = " google ";
  const result = validateAIObservationResponse(output, request());
  assert.equal(result.success, true);
  assert.equal(result.data.analysisId, "analysis-1");
  assert.equal(result.data.observations[0].narrative.title, "Box front inspection");
  assert.equal(result.data.modelExecution.provider, "google");
});

test("signal without references accepts null region and model score", () => {
  const output = response([observation("image-1", "boxFront", { status: "concern", signals: [signal()] })]);
  const result = validateAIObservationResponse(output, request());
  assert.equal(result.success, true);
  assert.deepEqual(result.data.observations[0].signals[0].referenceIds, []);
});

test("valid reference match links requested case, image, and signal", () => {
  const output = response([observation("image-1", "boxFront", {
    status: "concern",
    signals: [signal({ referenceIds: ["case-1"] })],
  })]);
  output.referenceMatches = [{
    caseId: "case-1",
    similarity: "high",
    imageIds: ["image-1"],
    signalCodes: ["missing-logo"],
    reason: "The same missing logo is visible.",
  }];
  assert.equal(validateAIObservationResponse(output, request()).success, true);
});

test("reference match accepts a case link from any selected image with the same signal code", () => {
  const input = request([requestImage("image-1", "boxFront"), requestImage("image-2", "boxBack")]);
  const output = response([
    observation("image-1", "boxFront", { status: "concern", signals: [signal()] }),
    observation("image-2", "boxBack", { status: "concern", signals: [signal({ referenceIds: ["official-1", "case-1"] })] }),
  ]);
  output.referenceMatches = [{
    caseId: "case-1",
    similarity: "high",
    imageIds: ["image-1", "image-2"],
    signalCodes: ["missing-logo"],
    reason: "The linked signal appears on a selected image.",
  }];
  assert.equal(validateAIObservationResponse(output, input).success, true);
});

test("analysis and contract identifiers must match the request", () => {
  const badAnalysis = response();
  badAnalysis.analysisId = "other";
  issue(validateAIObservationResponse(badAnalysis, request()), "$.analysisId", "analysis_id_mismatch");
  const badContract = response();
  badContract.contractVersion = "other";
  issue(validateAIObservationResponse(badContract, request()), "$.contractVersion", "contract_version_mismatch");
});

test("unknown, duplicate, missing, and changed image observations are rejected", () => {
  const unknown = response([observation("unknown", "boxFront")]);
  issue(validateAIObservationResponse(unknown, request()), "$.observations[0].imageId", "unknown_image_id");

  const twoImageRequest = request([requestImage("image-1", "boxFront"), requestImage("image-2", "facePaint")]);
  const duplicate = response([observation(), observation()]);
  issue(validateAIObservationResponse(duplicate, twoImageRequest), "$.observations[1].imageId", "duplicate");
  issue(validateAIObservationResponse(duplicate, twoImageRequest), "$.observations", "missing_observation");

  const missing = response([observation()]);
  issue(validateAIObservationResponse(missing, twoImageRequest), "$.observations", "observation_count_mismatch");

  const changed = response([observation("image-1", "facePaint")]);
  issue(validateAIObservationResponse(changed, request()), "$.observations[0].evidenceKey", "evidence_key_mismatch");
});

test("quality issues must be nonempty, unique, and keep none exclusive", () => {
  const empty = response([observation("image-1", "boxFront", { quality: { readable: true, issues: [], recaptureNeeded: false } })]);
  issue(validateAIObservationResponse(empty, request()), "$.observations[0].quality.issues", "min_items");
  const mixed = response([observation("image-1", "boxFront", { quality: { readable: true, issues: ["none", "blur"], recaptureNeeded: false } })]);
  issue(validateAIObservationResponse(mixed, request()), "$.observations[0].quality.issues", "none_with_other_issue");
  const duplicate = response([observation("image-1", "boxFront", { quality: { readable: true, issues: ["blur", "blur"], recaptureNeeded: false } })]);
  issue(validateAIObservationResponse(duplicate, request()), "$.observations[0].quality.issues[1]", "duplicate");
});

test("match requires readable quality and recapture requires user action", () => {
  const unreadable = response([observation("image-1", "boxFront", { quality: { readable: false, issues: ["blur"], recaptureNeeded: false } })]);
  issue(validateAIObservationResponse(unreadable, request()), "$.observations[0].quality.readable", "match_requires_readable");
  const recapture = response([observation("image-1", "boxFront", { quality: { readable: false, issues: ["blur"], recaptureNeeded: true }, status: "unclear" })]);
  issue(validateAIObservationResponse(recapture, request()), "$.observations[0].narrative.userAction", "recapture_action_required");
});

test("concern requires a clear signal, identity mismatch, or applicable garbled text", () => {
  const unsupportedConcern = response([observation("image-1", "boxFront", { status: "concern" })]);
  issue(validateAIObservationResponse(unsupportedConcern, request()), "$.observations[0].status", "concern_basis_required");
  const weakConcern = response([observation("image-1", "boxFront", { status: "concern", signals: [signal({ severity: "weak" })] })]);
  issue(validateAIObservationResponse(weakConcern, request()), "$.observations[0].status", "concern_basis_required");
  const clearMatch = response([observation("image-1", "boxFront", { signals: [signal()] })]);
  issue(validateAIObservationResponse(clearMatch, request()), "$.observations[0].status", "clear_signal_requires_concern");
  const clearUnclear = response([observation("image-1", "boxFront", {
    status: "unclear",
    signals: [signal()],
    quality: { readable: false, issues: ["blur"], recaptureNeeded: false },
  })]);
  issue(validateAIObservationResponse(clearUnclear, request()), "$.observations[0].status", "clear_signal_requires_concern");
});

test("model scores and normalized regions enforce finite bounds", () => {
  for (const modelScore of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const output = response([observation("image-1", "boxFront", { status: "concern", signals: [signal({ modelScore })] })]);
    issue(validateAIObservationResponse(output, request()), "$.observations[0].signals[0].modelScore", "invalid_model_score");
  }
  const badCoordinate = response([observation("image-1", "boxFront", { status: "concern", signals: [signal({ region: { x: -1, y: 0, width: 0.5, height: 0.5 } })] })]);
  issue(validateAIObservationResponse(badCoordinate, request()), "$.observations[0].signals[0].region.x", "invalid_coordinate");
  for (const region of [{ x: 0.8, y: 0, width: 0.3, height: 0.5 }, { x: 0, y: 0.8, width: 0.5, height: 0.3 }]) {
    const output = response([observation("image-1", "boxFront", { status: "concern", signals: [signal({ region })] })]);
    issue(validateAIObservationResponse(output, request()), "$.observations[0].signals[0].region", "region_out_of_bounds");
  }
});

test("signal codes are unique and reference ids must come from the request", () => {
  const duplicate = response([observation("image-1", "boxFront", { status: "concern", signals: [signal(), signal()] })]);
  issue(validateAIObservationResponse(duplicate, request()), "$.observations[0].signals[1].signalCode", "duplicate");
  const invented = response([observation("image-1", "boxFront", { status: "concern", signals: [signal({ referenceIds: ["invented"] })] })]);
  issue(validateAIObservationResponse(invented, request()), "$.observations[0].signals[0].referenceIds[0]", "unknown_reference_id");
});

test("identity fields and mismatch relationship are validated", () => {
  const mismatch = response([observation("image-1", "boxFront", { identityCheck: { status: "mismatch", observedProductNumber: "2069", observedProductName: null, reason: "Different number." } })]);
  issue(validateAIObservationResponse(mismatch, request()), "$.observations[0].status", "identity_mismatch_requires_concern");
  const blankNumber = response();
  blankNumber.observations[0].identityCheck.observedProductNumber = " ";
  issue(validateAIObservationResponse(blankNumber, request()), "$.observations[0].identityCheck.observedProductNumber", "non_empty_string");
  const blankReason = response();
  blankReason.observations[0].identityCheck.reason = "";
  issue(validateAIObservationResponse(blankReason, request()), "$.observations[0].identityCheck.reason", "non_empty_string");
});

test("identity mismatch is a valid concern basis without a clear signal", () => {
  const output = response([observation("image-1", "boxFront", {
    status: "concern",
    identityCheck: {
      status: "mismatch",
      observedProductNumber: "999",
      observedProductName: null,
      reason: "The observed identifier differs from the requested product.",
    },
  })]);

  assert.equal(validateAIObservationResponse(output, request()).success, true);
});

test("text integrity follows evidence role and garbled relationship rules", () => {
  for (const evidenceKey of ["facePaint", "accessories"]) {
    const input = request([requestImage("image-1", evidenceKey)]);
    const output = response([observation("image-1", evidenceKey, { textIntegrity: "coherent" })]);
    issue(validateAIObservationResponse(output, input), "$.observations[0].textIntegrity", "text_integrity_not_applicable");
  }
  const missing = response([observation("image-1", "boxFront", { textIntegrity: "not_applicable" })]);
  issue(validateAIObservationResponse(missing, request()), "$.observations[0].textIntegrity", "text_integrity_required");
  const garbled = response([observation("image-1", "boxFront", { textIntegrity: "garbled" })]);
  issue(validateAIObservationResponse(garbled, request()), "$.observations[0].status", "garbled_requires_concern");
  const unclear = response([observation("image-1", "boxFront", { status: "unclear", textIntegrity: "unclear", quality: { readable: false, issues: ["blur"], recaptureNeeded: false } })]);
  assert.equal(validateAIObservationResponse(unclear, request()).success, true);
});

test("applicable garbled text is a valid concern basis without a clear signal", () => {
  const output = response([observation("image-1", "boxFront", {
    status: "concern",
    textIntegrity: "garbled",
  })]);

  assert.equal(validateAIObservationResponse(output, request()).success, true);
});

test("mismatch and garbled text still reject match or unclear status", () => {
  for (const status of ["match", "unclear"]) {
    const mismatch = response([observation("image-1", "boxFront", {
      status,
      identityCheck: {
        status: "mismatch",
        observedProductNumber: "999",
        observedProductName: null,
        reason: "The observed identifier differs from the requested product.",
      },
    })]);
    issue(
      validateAIObservationResponse(mismatch, request()),
      "$.observations[0].status",
      "identity_mismatch_requires_concern",
    );

    const garbled = response([observation("image-1", "boxFront", {
      status,
      textIntegrity: "garbled",
      quality: status === "match"
        ? { readable: true, issues: ["none"], recaptureNeeded: false }
        : { readable: false, issues: ["blur"], recaptureNeeded: false },
    })]);
    issue(
      validateAIObservationResponse(garbled, request()),
      "$.observations[0].status",
      "garbled_requires_concern",
    );
  }
});

test("narrative requires content, recapture action, and avoids certainty claims", () => {
  for (const field of ["title", "visibleEvidence", "reason"]) {
    const output = response();
    output.observations[0].narrative[field] = " ";
    issue(validateAIObservationResponse(output, request()), `$.observations[0].narrative.${field}`, "non_empty_string");
  }
  const blankAction = response();
  blankAction.observations[0].narrative.userAction = " ";
  issue(validateAIObservationResponse(blankAction, request()), "$.observations[0].narrative.userAction", "non_empty_string");
  for (const sentence of [
    "정품 인증되었습니다.",
    "정품으로 인증됩니다.",
    "정품을 보증합니다.",
    "100% 정품입니다.",
    "가품으로 확정됩니다.",
    "가품 확정입니다.",
  ]) {
    const output = response();
    output.observations[0].narrative.reason = sentence;
    issue(validateAIObservationResponse(output, request()), "$.observations[0].narrative.reason", "forbidden_claim");
  }
});

test("explicit certainty disclaimers are allowed while mixed certainty claims are rejected", () => {
  for (const sentence of [
    "정품 인증이 아닙니다.",
    "정품 인증을 의미하지 않습니다.",
    "정품 보증이 아닙니다.",
    "정품 보증을 의미하지 않습니다.",
    "100% 정품이라는 뜻이 아닙니다.",
    "가품 확정이 아닙니다.",
    "가품 확정을 의미하지 않습니다.",
    "가품으로 확정한 결과가 아닙니다.",
    "이 결과는 정품 인증이나 가품 확정을 의미하지 않습니다.",
  ]) {
    const output = response();
    output.observations[0].narrative.reason = sentence;
    assert.equal(validateAIObservationResponse(output, request()).success, true, sentence);
  }

  const mixed = response();
  mixed.observations[0].narrative.reason = "정품 인증되었습니다. 이 결과는 가품 확정을 의미하지 않습니다.";
  issue(validateAIObservationResponse(mixed, request()), "$.observations[0].narrative.reason", "forbidden_claim");
});

test("certainty claim safety applies to every narrative string field", () => {
  for (const field of ["title", "visibleEvidence", "reason", "userAction"]) {
    const output = response();
    output.observations[0].narrative[field] = "정품을 보증합니다.";
    issue(validateAIObservationResponse(output, request()), `$.observations[0].narrative.${field}`, "forbidden_claim");
  }
});

test("English certainty claims are rejected case-insensitively while explicit disclaimers remain valid", () => {
  for (const sentence of [
    "Authentic Packaging",
    "Authentic Back Packaging",
    "Verified authentic",
    "certified AUTHENTIC",
    "Definitely authentic",
    "Genuine product",
    "Confirmed counterfeit",
    "DEFINITELY COUNTERFEIT",
    "This is consistent with official Nendoroid packaging.",
    "The print complies with official manufacturer standards.",
  ]) {
    const output = response();
    output.observations[0].narrative.reason = sentence;
    issue(validateAIObservationResponse(output, request()), "$.observations[0].narrative.reason", "forbidden_claim");
  }

  for (const sentence of [
    "This is not an authenticity certification.",
    "No authenticity conclusion can be made.",
    "This does not confirm that the item is genuine.",
    "This does not establish that the item is counterfeit.",
    "No clear concern was observed, but authenticity was not determined.",
    "The Good Smile Company logo is visible.",
  ]) {
    const output = response();
    output.observations[0].narrative.reason = sentence;
    assert.equal(validateAIObservationResponse(output, request()).success, true, sentence);
  }

  const mixed = response();
  mixed.observations[0].narrative.reason = "Authentic Packaging. This is not an authenticity certification.";
  issue(validateAIObservationResponse(mixed, request()), "$.observations[0].narrative.reason", "forbidden_claim");
});

test("certainty claim safety also applies to identity reason", () => {
  const output = response();
  output.observations[0].identityCheck.reason = "Verified authentic";
  issue(validateAIObservationResponse(output, request()), "$.observations[0].identityCheck.reason", "forbidden_claim");
});

test("official comparison language requires official request references", () => {
  const input = request();
  input.references.officialProductReferences = [];

  const output = response();
  output.observations[0].identityCheck.reason = "The packaging is consistent with official Good Smile Company standards.";
  issue(
    validateAIObservationResponse(output, input),
    "$.observations[0].identityCheck.reason",
    "ungrounded_official_comparison",
  );

  const logoOnly = response();
  logoOnly.observations[0].narrative.visibleEvidence = "The Good Smile Company logo is visible.";
  assert.equal(validateAIObservationResponse(logoOnly, input).success, true);
});

test("barcode comparisons require JAN grounding while neutral digit transcription remains valid", () => {
  const input = request([requestImage("image-1", "barcode")]);
  input.references.officialProductReferences = [];

  const unsupported = response([observation("image-1", "barcode")]);
  unsupported.observations[0].narrative.reason = "The barcode matches the expected format.";
  issue(
    validateAIObservationResponse(unsupported, input),
    "$.observations[0].narrative.reason",
    "ungrounded_barcode_claim",
  );

  const neutral = response([observation("image-1", "barcode")]);
  neutral.observations[0].narrative.visibleEvidence = "The visible digits read 4580590170801.";
  assert.equal(validateAIObservationResponse(neutral, input).success, true);

  input.product.janCode = "4580590170801";
  const grounded = response([observation("image-1", "barcode", {
    signals: [signal({
      signalCode: "visible-jan",
      severity: "info",
      observedValue: "4580590170801",
      expectedValue: "4580590170801",
    })],
  })]);
  grounded.observations[0].narrative.reason = "The visible JAN matches the request product JAN.";
  assert.equal(validateAIObservationResponse(grounded, input).success, true);
});

test("signal expected values require request references or exact product metadata", () => {
  const input = request();
  input.references.officialProductReferences = [];

  for (const expectedValue of ["No such text", "Official standard", "Expected packaging", "Normal retail marking"]) {
    const output = response([observation("image-1", "boxFront", {
      signals: [signal({ severity: "info", expectedValue })],
    })]);
    issue(
      validateAIObservationResponse(output, input),
      "$.observations[0].signals[0].expectedValue",
      "ungrounded_expected_value",
    );
  }

  const visibleOnly = response([observation("image-1", "boxFront", {
    signals: [signal({
      severity: "info",
      observedValue: "MOCK TEST DATA",
      expectedValue: null,
    })],
  })]);
  assert.equal(validateAIObservationResponse(visibleOnly, input).success, true);

  const metadataGrounded = response([observation("image-1", "boxFront", {
    signals: [signal({ severity: "info", expectedValue: "803" })],
  })]);
  assert.equal(validateAIObservationResponse(metadataGrounded, input).success, true);

  const referenceInput = request();
  const referenceGrounded = response([observation("image-1", "boxFront", {
    signals: [signal({
      severity: "info",
      expectedValue: "No such text",
      referenceIds: ["official-1"],
    })],
  })]);
  assert.equal(validateAIObservationResponse(referenceGrounded, referenceInput).success, true);
});

test("metadata grounding uses an evidence-role allowlist", () => {
  function validateMetadata(evidenceKey, expectedValue, configure = () => {}) {
    const input = request([requestImage("image-1", evidenceKey)]);
    input.references.officialProductReferences = [];
    input.product.release = { type: "initial", releasedAt: "2026-01" };
    input.product.expectedAccessories = [{
      accessoryId: "accessory-1",
      name: "Interchangeable face plate",
      quantity: 1,
      required: true,
    }];
    configure(input);
    const output = response([observation("image-1", evidenceKey, {
      signals: [signal({ severity: "info", expectedValue })],
    })]);
    return validateAIObservationResponse(output, input);
  }

  for (const [evidenceKey, expectedValue] of [
    ["facePaint", "Good Smile Company"],
    ["boxFront", "Interchangeable face plate"],
    ["baseMark", "2026-01"],
    ["accessories", "803"],
    ["barcode", "Good Smile Company"],
  ]) {
    issue(
      validateMetadata(evidenceKey, expectedValue),
      "$.observations[0].signals[0].expectedValue",
      "ungrounded_expected_value",
    );
  }

  assert.equal(
    validateMetadata("accessories", "Interchangeable face plate").success,
    true,
  );
  assert.equal(validateMetadata("boxFront", "803").success, true);
  assert.equal(
    validateMetadata("barcode", "4580590170801", (input) => {
      input.product.janCode = "4580590170801";
    }).success,
    true,
  );

  issue(
    validateMetadata("boxBack", "null", (input) => {
      input.product.janCode = null;
      input.product.seriesName = null;
      input.product.edition = null;
    }),
    "$.observations[0].signals[0].expectedValue",
    "ungrounded_expected_value",
  );
});

test("barcode signal expected value cannot invent grounding when request JAN is null", () => {
  const input = request([requestImage("image-1", "barcode")]);
  input.references.officialProductReferences = [];
  const output = response([observation("image-1", "barcode", {
    signals: [signal({
      severity: "info",
      observedValue: "4580590170801",
      expectedValue: "4580590170801",
    })],
  })]);
  issue(
    validateAIObservationResponse(output, input),
    "$.observations[0].signals[0].expectedValue",
    "ungrounded_expected_value",
  );
});

test("first photo baseline certainty and grounding phrases are rejected as a regression fixture", () => {
  const input = request([
    requestImage("image-1", "boxFront"),
    requestImage("image-2", "boxBack"),
    requestImage("image-3", "barcode"),
  ]);
  input.references.officialProductReferences = [];
  input.references.reviewedCases = [];

  const output = response([
    observation("image-1", "boxFront", {
      narrative: {
        title: "Authentic Packaging",
        visibleEvidence: "The logo is visible.",
        reason: "The box is consistent with official Good Smile Company standards.",
        userAction: null,
      },
    }),
    observation("image-2", "boxBack", {
      narrative: {
        title: "Authentic Back Packaging",
        visibleEvidence: "Small warning text is present.",
        reason: "The layout is consistent with official Nendoroid production standards.",
        userAction: null,
      },
    }),
    observation("image-3", "barcode", {
      signals: [signal({ severity: "info", expectedValue: "No such text" })],
      narrative: {
        title: "Barcode inspection",
        visibleEvidence: "A barcode area is visible.",
        reason: "The barcode matches the expected format.",
        userAction: null,
      },
    }),
  ]);
  const result = validateAIObservationResponse(output, input);
  issue(result, "$.observations[0].narrative.title", "forbidden_claim");
  issue(result, "$.observations[0].narrative.reason", "ungrounded_official_comparison");
  issue(result, "$.observations[2].narrative.reason", "ungrounded_barcode_claim");
  issue(result, "$.observations[2].signals[0].expectedValue", "ungrounded_expected_value");
});

test("reference matches reject invented or official ids, duplicate cases, and invalid linkage", () => {
  const base = { caseId: "case-1", similarity: "high", imageIds: ["image-1"], signalCodes: ["missing-logo"], reason: "Same feature." };
  const observed = observation("image-1", "boxFront", { status: "concern", signals: [signal()] });
  for (const caseId of ["invented", "official-1"]) {
    const output = response([observed]);
    output.referenceMatches = [{ ...base, caseId }];
    issue(validateAIObservationResponse(output, request()), "$.referenceMatches[0].caseId", "unknown_case_id");
  }
  const duplicate = response([observed]);
  duplicate.referenceMatches = [base, { ...base }];
  issue(validateAIObservationResponse(duplicate, request()), "$.referenceMatches[1].caseId", "duplicate");
  for (const [field, value, code] of [["imageIds", [], "min_items"], ["signalCodes", [], "min_items"], ["imageIds", ["unknown"], "unknown_image_id"], ["signalCodes", ["other"], "unknown_signal_code"]]) {
    const output = response([observed]);
    output.referenceMatches = [{ ...base, [field]: value }];
    issue(validateAIObservationResponse(output, request()), `$.referenceMatches[0].${field}${value.length ? "[0]" : ""}`, code);
  }
});

test("reference match signal must directly reference the matched case", () => {
  const baseMatch = {
    caseId: "case-1",
    similarity: "high",
    imageIds: ["image-1"],
    signalCodes: ["missing-logo"],
    reason: "Same feature.",
  };
  const inputWithSecondCase = request();
  inputWithSecondCase.references.reviewedCases.push({
    ...inputWithSecondCase.references.reviewedCases[0],
    caseId: "case-2",
  });

  for (const [input, referenceIds] of [
    [request(), []],
    [inputWithSecondCase, ["case-2"]],
    [request(), ["official-1"]],
  ]) {
    const output = response([observation("image-1", "boxFront", {
      status: "concern",
      signals: [signal({ referenceIds })],
    })]);
    output.referenceMatches = [baseMatch];
    issue(
      validateAIObservationResponse(output, input),
      "$.referenceMatches[0].signalCodes[0]",
      "case_signal_not_linked",
    );
  }
});

test("case link on an image outside the match cannot support the reference match", () => {
  const input = request([requestImage("image-1", "boxFront"), requestImage("image-2", "boxBack")]);
  const output = response([
    observation("image-1", "boxFront", { status: "concern", signals: [signal()] }),
    observation("image-2", "boxBack", { status: "concern", signals: [signal({ referenceIds: ["case-1"] })] }),
  ]);
  output.referenceMatches = [{
    caseId: "case-1",
    similarity: "high",
    imageIds: ["image-1"],
    signalCodes: ["missing-logo"],
    reason: "Only an unselected image links the case.",
  }];
  issue(
    validateAIObservationResponse(output, input),
    "$.referenceMatches[0].signalCodes[0]",
    "case_signal_not_linked",
  );
});

test("model execution requires provider, model, valid time, and strict fields", () => {
  for (const field of ["provider", "modelName"]) {
    const output = response();
    output.modelExecution[field] = " ";
    issue(validateAIObservationResponse(output, request()), `$.modelExecution.${field}`, "non_empty_string");
  }
  const badTime = response();
  badTime.modelExecution.completedAt = "2026-07-22";
  issue(validateAIObservationResponse(badTime, request()), "$.modelExecution.completedAt", "invalid_datetime");
  const unknown = response();
  unknown.modelExecution.apiKey = "secret";
  issue(validateAIObservationResponse(unknown, request()), "$.modelExecution.apiKey", "unknown_field");
});

test("duplicate observation path keeps its original index after an invalid item", () => {
  const input = request([requestImage("image-1", "boxFront"), requestImage("duplicate", "boxFront"), requestImage("image-3", "boxFront")]);
  const output = response([{}, observation("duplicate"), observation("duplicate")]);
  issue(validateAIObservationResponse(output, input), "$.observations[2].imageId", "duplicate");
});

test("duplicate signal path keeps its original index after an invalid item", () => {
  const output = response([observation("image-1", "boxFront", {
    status: "concern",
    signals: [{}, signal({ signalCode: "duplicate" }), signal({ signalCode: "duplicate" })],
  })]);
  issue(validateAIObservationResponse(output, request()), "$.observations[0].signals[2].signalCode", "duplicate");
});

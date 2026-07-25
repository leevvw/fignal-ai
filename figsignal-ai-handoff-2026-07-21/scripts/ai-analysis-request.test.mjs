import assert from "node:assert/strict";
import test from "node:test";

import { getMissingRequiredEvidenceKeys } from "../app/api/analyze/contracts/ai-analysis-request.ts";
import { validateAIAnalysisRequest } from "../app/api/analyze/contracts/ai-analysis-request-validator.ts";

function image(imageId, evidenceKey, requirement, referenceId = `asset-${imageId}`) {
  return {
    imageId,
    evidenceKey,
    requirement,
    mimeType: "image/jpeg",
    asset: { type: "internalReference", referenceId },
  };
}

function minimalRequest() {
  return {
    analysisId: "analysis-1",
    specimenId: null,
    product: {
      productId: "nendoroid-803",
      nendoroidNumber: "803",
      name: "Nendoroid Conan Edogawa",
      localizedNames: { ko: "넨도로이드 에도가와 코난", en: "Nendoroid Conan Edogawa" },
      characterName: "Conan Edogawa",
      seriesName: null,
      manufacturer: "Good Smile Company",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images: [image("image-1", "boxFront", "required")],
    references: {
      officialProductReferences: [],
      reviewedCases: [],
    },
    contractVersion: "2.0",
    policyVersion: "policy-1",
    requestedAt: "2026-07-22T09:30:00+09:00",
  };
}

function issue(result, path, code) {
  assert.equal(result.success, false);
  assert.ok(result.issues.some((item) => item.path === path && item.code === code), `${path} should have ${code}`);
}

test("minimal request accepts null specimen, no optional images, missing required roles, and empty accessories", () => {
  const result = validateAIAnalysisRequest(minimalRequest());
  assert.equal(result.success, true);
  assert.equal(result.data.specimenId, null);
  assert.deepEqual(result.data.product.expectedAccessories, []);
});

test("successful DTO strings are trimmed while internal spaces remain", () => {
  const request = minimalRequest();
  request.product.productId = " product-1 ";
  request.product.name = "  Nendoroid Hitori Gotoh  ";
  request.images[0].imageId = " image-1 ";
  request.references.officialProductReferences = [{
    referenceId: " official-1 ",
    sourceType: "manufacturer",
    sourceUrl: "  https://example.com/reference  ",
    imageRole: "productOverview",
    edition: null,
    asset: null,
    observations: [],
  }];

  const result = validateAIAnalysisRequest(request);
  assert.equal(result.success, true);
  assert.equal(result.data.product.productId, "product-1");
  assert.equal(result.data.product.name, "Nendoroid Hitori Gotoh");
  assert.equal(result.data.images[0].imageId, "image-1");
  assert.equal(result.data.references.officialProductReferences[0].sourceUrl, "https://example.com/reference");
});

test("images with different evidence roles are valid", () => {
  const request = minimalRequest();
  request.images.push(
    image("image-2", "accessories", "optional"),
    image("image-3", "purchaseProof", "optional"),
  );
  assert.equal(validateAIAnalysisRequest(request).success, true);
});

test("one accessories image is valid", () => {
  const request = minimalRequest();
  request.images = [image("image-1", "accessories", "optional")];
  assert.equal(validateAIAnalysisRequest(request).success, true);
});

test("duplicate optional and required evidence roles are rejected", () => {
  const duplicateOptional = minimalRequest();
  duplicateOptional.images = [
    image("image-1", "accessories", "optional", "asset-1"),
    image("image-2", "accessories", "optional", "asset-2"),
  ];
  const duplicateOptionalResult = validateAIAnalysisRequest(duplicateOptional);
  issue(
    duplicateOptionalResult,
    "$.images[1].evidenceKey",
    "duplicate_evidence_key",
  );
  assert.ok(duplicateOptionalResult.issues.some((item) =>
    item.path === "$.images[1].evidenceKey"
    && item.code === "duplicate_evidence_key"
    && item.message === "Only one image is allowed per evidence role."
  ));

  const duplicateRequired = minimalRequest();
  duplicateRequired.images.push(image("image-2", "boxFront", "required", "asset-2"));
  issue(
    validateAIAnalysisRequest(duplicateRequired),
    "$.images[1].evidenceKey",
    "duplicate_evidence_key",
  );
});

test("duplicate evidence role keeps the original index after an invalid image", () => {
  const request = minimalRequest();
  request.images = [
    {},
    image("image-1", "accessories", "optional", "asset-1"),
    image("image-2", "accessories", "optional", "asset-2"),
  ];
  issue(
    validateAIAnalysisRequest(request),
    "$.images[2].evidenceKey",
    "duplicate_evidence_key",
  );
});

test("official text reference may have a null asset", () => {
  const request = minimalRequest();
  request.references.officialProductReferences.push({
    referenceId: "official-1",
    sourceType: "manufacturer",
    sourceUrl: "https://example.com/reference",
    imageRole: "productOverview",
    edition: null,
    asset: null,
    observations: [],
  });
  assert.equal(validateAIAnalysisRequest(request).success, true);
});

test("release accepts normalized month and exact ISO date precision", () => {
  const monthRequest = minimalRequest();
  monthRequest.product.release = { type: "initial", releasedAt: "2019-01" };
  assert.equal(validateAIAnalysisRequest(monthRequest).success, true);
  const dateRequest = minimalRequest();
  dateRequest.product.release = { type: "rerelease", releasedAt: "2021-09-15" };
  assert.equal(validateAIAnalysisRequest(dateRequest).success, true);
});

test("parts and unknown evidence keys are rejected", () => {
  for (const evidenceKey of ["parts", "unknown"]) {
    const request = minimalRequest();
    request.images[0].evidenceKey = evidenceKey;
    issue(validateAIAnalysisRequest(request), "$.images[0].evidenceKey", "invalid_evidence_key");
  }
});

test("image requirement must match its evidence key", () => {
  const requiredRequest = minimalRequest();
  requiredRequest.images[0].requirement = "optional";
  issue(validateAIAnalysisRequest(requiredRequest), "$.images[0].requirement", "requirement_mismatch");

  const optionalRequest = minimalRequest();
  optionalRequest.images = [image("image-1", "accessories", "required")];
  issue(validateAIAnalysisRequest(optionalRequest), "$.images[0].requirement", "requirement_mismatch");
});

test("duplicate image ids and user asset references are rejected", () => {
  const duplicateId = minimalRequest();
  duplicateId.images.push(image("image-1", "boxBack", "required", "asset-2"));
  issue(validateAIAnalysisRequest(duplicateId), "$.images[1].imageId", "duplicate");

  const duplicateAsset = minimalRequest();
  duplicateAsset.images.push(image("image-2", "boxBack", "required", "asset-image-1"));
  issue(validateAIAnalysisRequest(duplicateAsset), "$.images[1].asset.referenceId", "duplicate");
});

test("normalized image ids and asset references are checked for duplicates", () => {
  const duplicateId = minimalRequest();
  duplicateId.images.push(image(" image-1 ", "boxBack", "required", "asset-2"));
  issue(validateAIAnalysisRequest(duplicateId), "$.images[1].imageId", "duplicate");

  const duplicateAsset = minimalRequest();
  duplicateAsset.images[0].asset.referenceId = "asset-1";
  duplicateAsset.images.push(image("image-2", "boxBack", "required", " asset-1 "));
  issue(validateAIAnalysisRequest(duplicateAsset), "$.images[1].asset.referenceId", "duplicate");
});

test("duplicate image issue keeps the original index after an invalid item", () => {
  const request = minimalRequest();
  request.images = [
    {},
    image("duplicate", "boxFront", "required", "asset-1"),
    image("duplicate", "boxBack", "required", "asset-2"),
  ];
  issue(validateAIAnalysisRequest(request), "$.images[2].imageId", "duplicate");
});

test("empty asset reference, unsupported MIME, and zero images are rejected", () => {
  const emptyAsset = minimalRequest();
  emptyAsset.images[0].asset.referenceId = " ";
  issue(validateAIAnalysisRequest(emptyAsset), "$.images[0].asset.referenceId", "non_empty_string");

  const unsupportedMime = minimalRequest();
  unsupportedMime.images[0].mimeType = "image/gif";
  issue(validateAIAnalysisRequest(unsupportedMime), "$.images[0].mimeType", "invalid_enum");

  const noImages = minimalRequest();
  noImages.images = [];
  issue(validateAIAnalysisRequest(noImages), "$.images", "min_items");
});

test("whitespace-only identifiers remain invalid", () => {
  const request = minimalRequest();
  request.analysisId = "   ";
  issue(validateAIAnalysisRequest(request), "$.analysisId", "non_empty_string");
});

test("required product identifiers reject empty strings", () => {
  for (const field of ["productId", "nendoroidNumber"]) {
    const request = minimalRequest();
    request.product[field] = "";
    issue(validateAIAnalysisRequest(request), `$.product.${field}`, "non_empty_string");
  }
});

test("release type and calendar date are validated", () => {
  const badType = minimalRequest();
  badType.product.release = { type: "unknown", releasedAt: "2019-01" };
  issue(validateAIAnalysisRequest(badType), "$.product.release.type", "invalid_enum");

  const badDate = minimalRequest();
  badDate.product.release = { type: "initial", releasedAt: "2019-13" };
  issue(validateAIAnalysisRequest(badDate), "$.product.release.releasedAt", "invalid_date");
});

test("accessory quantity must be positive and accessory ids must be unique", () => {
  for (const quantity of [0, -1]) {
    const request = minimalRequest();
    request.product.expectedAccessories = [{ accessoryId: "face", name: "Face", quantity, required: true }];
    issue(validateAIAnalysisRequest(request), "$.product.expectedAccessories[0].quantity", "invalid_quantity");
  }

  const duplicate = minimalRequest();
  duplicate.product.expectedAccessories = [
    { accessoryId: "face", name: "Face A", quantity: 1, required: true },
    { accessoryId: "face", name: "Face B", quantity: null, required: null },
  ];
  issue(validateAIAnalysisRequest(duplicate), "$.product.expectedAccessories[1].accessoryId", "duplicate");
});

test("duplicate accessory issue keeps the original index after an invalid item", () => {
  const request = minimalRequest();
  request.product.expectedAccessories = [
    {},
    { accessoryId: "duplicate", name: "Face A", quantity: 1, required: true },
    { accessoryId: "duplicate", name: "Face B", quantity: 1, required: false },
  ];
  issue(validateAIAnalysisRequest(request), "$.product.expectedAccessories[2].accessoryId", "duplicate");
});

test("official references validate unique ids, source types, and HTTP URLs", () => {
  const reference = {
    referenceId: "official-1",
    sourceType: "manufacturer",
    sourceUrl: "https://example.com/reference",
    imageRole: "boxFront",
    edition: null,
    asset: null,
    observations: [],
  };
  const duplicate = minimalRequest();
  duplicate.references.officialProductReferences = [reference, { ...reference }];
  issue(validateAIAnalysisRequest(duplicate), "$.references.officialProductReferences[1].referenceId", "duplicate");

  const badSource = minimalRequest();
  badSource.references.officialProductReferences = [{ ...reference, sourceType: "community" }];
  issue(validateAIAnalysisRequest(badSource), "$.references.officialProductReferences[0].sourceType", "invalid_enum");

  const badUrl = minimalRequest();
  badUrl.references.officialProductReferences = [{ ...reference, sourceUrl: "ftp://example.com/reference" }];
  issue(validateAIAnalysisRequest(badUrl), "$.references.officialProductReferences[0].sourceUrl", "invalid_url");
});

test("duplicate official reference issue keeps the original index after an invalid item", () => {
  const reference = {
    referenceId: "duplicate",
    sourceType: "manufacturer",
    sourceUrl: null,
    imageRole: "productOverview",
    edition: null,
    asset: null,
    observations: [],
  };
  const request = minimalRequest();
  request.references.officialProductReferences = [{}, reference, { ...reference }];
  issue(validateAIAnalysisRequest(request), "$.references.officialProductReferences[2].referenceId", "duplicate");
});

function reviewedCase(overrides = {}) {
  return {
    caseId: "case-1",
    productId: "nendoroid-803",
    edition: null,
    evidenceStrength: "official_confirmed",
    label: "counterfeit",
    observations: [{
      referenceObservationId: "observation-1",
      evidenceKey: "boxFront",
      signalCode: "missing-logo",
      objectRole: "counterfeit",
      description: "Logo is absent.",
    }],
    assets: [{
      assetId: "case-asset-1",
      imageRole: "boxFront",
      objectRole: "comparison",
      asset: { type: "internalReference", referenceId: "resolved-case-image-1" },
    }],
    ...overrides,
  };
}

test("reviewed cases must belong to the analysis product", () => {
  const matching = minimalRequest();
  matching.references.reviewedCases = [reviewedCase()];
  assert.equal(validateAIAnalysisRequest(matching).success, true);

  const mismatch = minimalRequest();
  mismatch.references.reviewedCases = [reviewedCase({ productId: "nendoroid-2069" })];
  issue(
    validateAIAnalysisRequest(mismatch),
    "$.references.reviewedCases[0].productId",
    "product_mismatch",
  );

  const secondMismatch = minimalRequest();
  secondMismatch.references.reviewedCases = [
    reviewedCase(),
    reviewedCase({ caseId: "case-2", productId: "nendoroid-2069" }),
  ];
  issue(
    validateAIAnalysisRequest(secondMismatch),
    "$.references.reviewedCases[1].productId",
    "product_mismatch",
  );
});

test("reviewed cases reject duplicate case and case asset ids", () => {
  const duplicateCase = minimalRequest();
  duplicateCase.references.reviewedCases = [reviewedCase(), reviewedCase()];
  issue(validateAIAnalysisRequest(duplicateCase), "$.references.reviewedCases[1].caseId", "duplicate");

  const duplicateAsset = minimalRequest();
  const item = reviewedCase();
  item.assets.push({ ...item.assets[0] });
  duplicateAsset.references.reviewedCases = [item];
  issue(validateAIAnalysisRequest(duplicateAsset), "$.references.reviewedCases[0].assets[1].assetId", "duplicate");
});

test("reviewed cases validate evidence strength and case label", () => {
  const badStrength = minimalRequest();
  badStrength.references.reviewedCases = [reviewedCase({ evidenceStrength: "uncertain" })];
  issue(validateAIAnalysisRequest(badStrength), "$.references.reviewedCases[0].evidenceStrength", "invalid_enum");

  const badLabel = minimalRequest();
  badLabel.references.reviewedCases = [reviewedCase({ label: "likely_counterfeit" })];
  issue(validateAIAnalysisRequest(badLabel), "$.references.reviewedCases[0].label", "invalid_enum");
});

test("unreviewed community question remains a contract-compatible strength", () => {
  const request = minimalRequest();
  request.references.reviewedCases = [reviewedCase({
    evidenceStrength: "unreviewed_community_question",
    label: "uncertain",
  })];
  assert.equal(validateAIAnalysisRequest(request).success, true);
});

test("strict objects reject unknown top-level fields", () => {
  const request = minimalRequest();
  request.sessionToken = "secret";
  issue(validateAIAnalysisRequest(request), "$.sessionToken", "unknown_field");
});

test("missing required evidence calculation returns only absent required roles", () => {
  const allRequired = [
    image("1", "boxFront", "required"),
    image("2", "boxBack", "required"),
    image("3", "barcode", "required"),
    image("4", "baseMark", "required"),
    image("5", "facePaint", "required"),
  ];
  assert.deepEqual(getMissingRequiredEvidenceKeys(allRequired), []);
  assert.deepEqual(
    getMissingRequiredEvidenceKeys([allRequired[0], allRequired[0], image("6", "accessories", "optional")]),
    ["boxBack", "barcode", "baseMark", "facePaint"],
  );
});

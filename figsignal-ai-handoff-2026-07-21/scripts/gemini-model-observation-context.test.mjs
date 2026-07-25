import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  buildGeminiModelObservationContext,
  serializeGeminiModelObservationContext,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";

function request() {
  return {
    analysisId: "analysis-must-not-leak",
    specimenId: "specimen-must-not-leak",
    product: {
      productId: "product-1",
      nendoroidNumber: "2069",
      name: "Nendoroid Hitori Gotoh",
      localizedNames: { ko: "넨도로이드 고토 히토리" },
      characterName: "Hitori Gotoh",
      seriesName: "Bocchi the Rock!",
      manufacturer: "Good Smile Company",
      edition: "First Release",
      release: { type: "initial", releasedAt: "2023-08" },
      janCode: "4580590171264",
      expectedAccessories: [{
        accessoryId: "guitar",
        name: "Guitar",
        quantity: 1,
        required: true,
      }],
    },
    images: [{
      imageId: "image-front",
      evidenceKey: "boxFront",
      requirement: "required",
      mimeType: "image/jpeg",
      asset: {
        type: "internalReference",
        referenceId: "SECRET-USER-ASSET",
      },
    }],
    references: {
      officialProductReferences: [{
        referenceId: "official-1",
        sourceType: "manufacturer",
        sourceUrl: "https://secret.example/official",
        imageRole: "boxFront",
        edition: null,
        asset: {
          type: "internalReference",
          referenceId: "SECRET-OFFICIAL-ASSET",
        },
        observations: [{
          referenceObservationId: "official-observation-1",
          evidenceKey: "boxFront",
          signalCode: "visible_logo",
          objectRole: "comparison",
          description: "Observation text may contain authentic as ordinary authored text.",
        }],
      }],
      reviewedCases: [{
        caseId: "case-1",
        productId: "product-1",
        edition: null,
        evidenceStrength: "official_confirmed",
        label: "counterfeit",
        observations: [{
          referenceObservationId: "case-observation-1",
          evidenceKey: "boxFront",
          signalCode: "print_feature",
          objectRole: "mixed_parts",
          description: "Explicit comparison observation.",
        }],
        assets: [{
          assetId: "case-asset-1",
          imageRole: "boxFront",
          objectRole: "counterfeit",
          asset: {
            type: "internalReference",
            referenceId: "SECRET-CASE-ASSET",
          },
        }],
      }],
    },
    contractVersion: "contract-must-not-leak",
    policyVersion: "policy-must-not-leak",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

test("Prompt-3 context builder is independent from the legacy builder", async () => {
  const source = await readFile(
    new URL(
      "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.equal(source.includes("buildGeminiObservationContext"), false);
  assert.equal(source.includes('from "./gemini-prompt.ts"'), false);
});

test("reviewed case answer labels and evidence grades are structurally excluded", () => {
  const context = buildGeminiModelObservationContext(request());
  const reviewedCase = context.reviewedCases[0];
  assert.deepEqual(Object.keys(reviewedCase).sort(), [
    "assets",
    "caseId",
    "edition",
    "observations",
    "productId",
  ]);
  assert.equal("label" in reviewedCase, false);
  assert.equal("evidenceStrength" in reviewedCase, false);
  assert.deepEqual(Object.keys(reviewedCase.assets[0]).sort(), [
    "assetId",
    "hasImageAsset",
    "imageRole",
  ]);
  assert.equal("objectRole" in reviewedCase.assets[0], false);
});

test("asset references, URLs, paths, and Base64 are excluded", () => {
  const serialized = serializeGeminiModelObservationContext(request());
  for (const forbidden of [
    "SECRET-USER-ASSET",
    "SECRET-OFFICIAL-ASSET",
    "SECRET-CASE-ASSET",
    "internalReference",
    "https://secret.example",
    "/Users/",
    "Base64",
    "inlineData",
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test("safe product and user image metadata are preserved", () => {
  const context = buildGeminiModelObservationContext(request());
  assert.deepEqual(context.product, request().product);
  assert.deepEqual(context.userImages, [{
    imageId: "image-front",
    evidenceKey: "boxFront",
    requirement: "required",
    mimeType: "image/jpeg",
  }]);
});

test("safe official reference metadata and observations are preserved", () => {
  const context = buildGeminiModelObservationContext(request());
  assert.deepEqual(context.officialProductReferences[0], {
    referenceId: "official-1",
    sourceType: "manufacturer",
    imageRole: "boxFront",
    edition: null,
    observations: [{
      referenceObservationId: "official-observation-1",
      evidenceKey: "boxFront",
      signalCode: "visible_logo",
      description: "Observation text may contain authentic as ordinary authored text.",
    }],
    hasImageAsset: true,
  });
});

test("safe reviewed case identity, observations, and image roles are preserved", () => {
  const context = buildGeminiModelObservationContext(request());
  assert.equal(context.reviewedCases[0].caseId, "case-1");
  assert.equal(context.reviewedCases[0].productId, "product-1");
  assert.deepEqual(
    context.reviewedCases[0].observations,
    [{
      referenceObservationId: "case-observation-1",
      evidenceKey: "boxFront",
      signalCode: "print_feature",
      description: "Explicit comparison observation.",
    }],
  );
  assert.deepEqual(context.reviewedCases[0].assets, [{
    assetId: "case-asset-1",
    imageRole: "boxFront",
    hasImageAsset: true,
  }]);
});

test("label-like source fields do not enter context while authored observations remain unchanged", () => {
  const context = buildGeminiModelObservationContext(request());
  const serialized = JSON.stringify(context);
  assert.equal(serialized.includes('"label"'), false);
  assert.equal(serialized.includes('"evidenceStrength"'), false);
  assert.equal(
    serialized.includes('"objectRole":"counterfeit"'),
    false,
  );
  assert.equal(
    context.officialProductReferences[0].observations[0].description,
    "Observation text may contain authentic as ordinary authored text.",
  );
  assert.equal("objectRole" in context.reviewedCases[0].observations[0], false);
  assert.equal(serialized.includes('"objectRole"'), false);
  for (const labelValue of [
    "counterfeit",
    "mixed_parts",
    "official_confirmed",
  ]) {
    assert.equal(serialized.includes(labelValue), false, labelValue);
  }
  assert.equal(serialized.includes('"label":"comparison"'), false);
});

test("builder is deterministic, returns fresh data, and does not mutate request", () => {
  const input = request();
  const before = structuredClone(input);
  const first = buildGeminiModelObservationContext(input);
  const second = buildGeminiModelObservationContext(input);
  assert.deepEqual(input, before);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.product, input.product);
  assert.notEqual(first.product.localizedNames, input.product.localizedNames);
  assert.notEqual(
    first.reviewedCases[0].observations,
    input.references.reviewedCases[0].observations,
  );
  assert.equal(
    serializeGeminiModelObservationContext(input),
    serializeGeminiModelObservationContext(input),
  );
});

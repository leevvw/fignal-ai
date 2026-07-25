import assert from "node:assert/strict";
import test from "node:test";

import {
  MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  SERVER_DERIVED_SIGNAL_CODE_VALUES,
} from "../app/api/analyze/providers/ai-model-observation-registry.ts";
import {
  GEMINI_OBSERVATION_PROMPT_VERSION,
} from "../app/api/analyze/providers/gemini/gemini-prompt.ts";
import {
  buildGeminiModelObservationContext,
  GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
  GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION,
  serializeGeminiModelObservationContext,
} from "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";

function request() {
  return {
    analysisId: "analysis-secret-not-context",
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
      janCode: null,
      expectedAccessories: [],
    },
    images: [{
      imageId: "image-1",
      evidenceKey: "boxFront",
      requirement: "required",
      mimeType: "image/jpeg",
      asset: {
        type: "internalReference",
        referenceId: "SECRET-ASSET-REFERENCE",
      },
    }],
    references: {
      officialProductReferences: [],
      reviewedCases: [],
    },
    contractVersion: "contract-secret-not-context",
    policyVersion: "policy-secret-not-context",
    requestedAt: "2026-07-25T00:00:00.000Z",
  };
}

test("prompt-3 has an independent exact version", () => {
  assert.equal(
    GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
    "gemini-model-observation-prompt-3",
  );
  assert.notEqual(
    GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
    GEMINI_OBSERVATION_PROMPT_VERSION,
  );
});

test("prompt requires one schema JSON object and one observation per image", () => {
  const prompt = GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION;
  assert.match(prompt, /exactly one JSON object/i);
  assert.match(prompt, /exactly one observation for every requested image/i);
  assert.match(prompt, /Never invent or alter imageId, evidenceKey, caseId, or referenceId/i);
});

test("prompt excludes server-owned conclusions and free narrative", () => {
  const prompt = GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION;
  for (const phrase of [
    "Do not create observation status",
    "Do not create recaptureNeeded",
    "Do not decide identity match or mismatch",
    "Do not create narrative",
    "Do not create a final verdict",
    "probability",
    "confidence",
    "official-quality conclusion",
  ]) {
    assert.equal(prompt.includes(phrase), true, phrase);
  }
});

test("prompt names exactly the candidate and forbidden derived signal registries", () => {
  const prompt = GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION;
  for (const code of MODEL_CANDIDATE_SIGNAL_CODE_VALUES) {
    assert.equal(prompt.includes(code), true);
  }
  for (const code of SERVER_DERIVED_SIGNAL_CODE_VALUES) {
    assert.equal(prompt.includes(code), true);
  }
  assert.match(prompt, /Use only these model-candidate signal codes/i);
  assert.match(prompt, /Never create these server-derived signal codes/i);
});

test("prompt defines text reading, severity, grounding, and null expectedValue", () => {
  const prompt = GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION;
  assert.match(prompt, /Do not guess unreadable text/i);
  assert.match(prompt, /barcode digits/i);
  assert.match(prompt, /completeness=complete/i);
  assert.match(prompt, /completeness=partial/i);
  assert.match(prompt, /info or weak severity/i);
  assert.match(prompt, /expectedValue to null/i);
  assert.match(prompt, /directly linked model-candidate signal/i);
});

test("Prompt-3 context excludes secrets, asset references, and Base64", () => {
  const structured = buildGeminiModelObservationContext(request());
  const context = serializeGeminiModelObservationContext(request());
  assert.equal(structured.userImages[0].imageId, "image-1");
  assert.match(context, /^\[ANALYSIS_CONTEXT\]\n/);
  for (const forbidden of [
    "SECRET-ASSET-REFERENCE",
    "internalReference",
    "analysis-secret-not-context",
    "contract-secret-not-context",
    "policy-secret-not-context",
    "Base64",
    "inlineData",
    "apiKey",
  ]) {
    assert.equal(context.includes(forbidden), false, forbidden);
  }
});

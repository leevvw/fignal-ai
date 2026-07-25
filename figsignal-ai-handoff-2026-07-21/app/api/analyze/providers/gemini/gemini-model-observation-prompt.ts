import type {
  AIAnalysisRequestDto,
} from "../../contracts/ai-analysis-request.ts";
import {
  MODEL_CANDIDATE_SIGNAL_CODE_VALUES,
  SERVER_DERIVED_SIGNAL_CODE_VALUES,
} from "../ai-model-observation-registry.ts";

export type GeminiModelReferenceObservation = {
  referenceObservationId: string;
  evidenceKey: AIAnalysisRequestDto["references"]["officialProductReferences"][number]["observations"][number]["evidenceKey"];
  signalCode: string;
  description: string;
};

export type GeminiModelObservationContext = {
  product: AIAnalysisRequestDto["product"];
  userImages: Array<{
    imageId: string;
    evidenceKey: AIAnalysisRequestDto["images"][number]["evidenceKey"];
    requirement: AIAnalysisRequestDto["images"][number]["requirement"];
    mimeType: AIAnalysisRequestDto["images"][number]["mimeType"];
  }>;
  officialProductReferences: Array<{
    referenceId: string;
    sourceType: AIAnalysisRequestDto["references"]["officialProductReferences"][number]["sourceType"];
    imageRole: AIAnalysisRequestDto["references"]["officialProductReferences"][number]["imageRole"];
    edition: string | null;
    observations: GeminiModelReferenceObservation[];
    hasImageAsset: boolean;
  }>;
  reviewedCases: Array<{
    caseId: string;
    productId: string;
    edition: string | null;
    observations: GeminiModelReferenceObservation[];
    assets: Array<{
      assetId: string;
      imageRole: AIAnalysisRequestDto["references"]["reviewedCases"][number]["assets"][number]["imageRole"];
      hasImageAsset: boolean;
    }>;
  }>;
};

export const GEMINI_MODEL_OBSERVATION_PROMPT_VERSION =
  "gemini-model-observation-prompt-3";

export const GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION = [
  "Return exactly one JSON object that follows the supplied JSON Schema and no other text.",
  "Create exactly one observation for every requested image.",
  "Never invent or alter imageId, evidenceKey, caseId, or referenceId values.",
  "Return only candidates directly visible in the submitted images: image quality, observed product number or name, textIntegrity, textReadings, model-candidate signals, and directly linked reviewed-case matches.",
  "Do not create observation status or any match, concern, or unclear conclusion.",
  "Do not create recaptureNeeded.",
  "Do not decide identity match or mismatch and do not create identity reasons.",
  "Do not create narrative, reason, title, visibleEvidence, or userAction fields.",
  "Do not create a final verdict, authenticity or counterfeit conclusion, probability, confidence, final summary, or official-quality conclusion.",
  "Do not use words such as match, authentic, genuine, verified, counterfeit, or official quality as conclusions.",
  "Do not guess unreadable text. Record barcode digits and other text only to the visible extent in textReadings.",
  "Use completeness=complete only when the full reading is visible; otherwise use completeness=partial.",
  `Use only these model-candidate signal codes: ${MODEL_CANDIDATE_SIGNAL_CODE_VALUES.join(", ")}.`,
  `Never create these server-derived signal codes: ${SERVER_DERIVED_SIGNAL_CODE_VALUES.join(", ")}.`,
  "Use only the info or weak severity allowed for the selected model-candidate signal by the Schema.",
  "Set every signal expectedValue to null.",
  "Attach referenceIds only when the signal directly used that official reference or reviewed case.",
  "Create a reference match only when every listed signalCode is a directly linked model-candidate signal on at least one listed image for that case.",
].join("\n");

export function buildGeminiModelObservationContext(
  request: AIAnalysisRequestDto,
): GeminiModelObservationContext {
  return {
    product: {
      ...request.product,
      localizedNames: { ...request.product.localizedNames },
      release: request.product.release
        ? { ...request.product.release }
        : null,
      expectedAccessories: request.product.expectedAccessories.map(
        (accessory) => ({ ...accessory }),
      ),
    },
    userImages: request.images.map(({
      imageId,
      evidenceKey,
      requirement,
      mimeType,
    }) => ({
      imageId,
      evidenceKey,
      requirement,
      mimeType,
    })),
    officialProductReferences:
      request.references.officialProductReferences.map((reference) => ({
        referenceId: reference.referenceId,
        sourceType: reference.sourceType,
        imageRole: reference.imageRole,
        edition: reference.edition,
        observations: reference.observations.map(({
          referenceObservationId,
          evidenceKey,
          signalCode,
          description,
        }) => ({
          referenceObservationId,
          evidenceKey,
          signalCode,
          description,
        })),
        hasImageAsset: reference.asset !== null,
      })),
    reviewedCases: request.references.reviewedCases.map((reviewedCase) => ({
      caseId: reviewedCase.caseId,
      productId: reviewedCase.productId,
      edition: reviewedCase.edition,
      observations: reviewedCase.observations.map(({
        referenceObservationId,
        evidenceKey,
        signalCode,
        description,
      }) => ({
        referenceObservationId,
        evidenceKey,
        signalCode,
        description,
      })),
      assets: reviewedCase.assets.map(({ assetId, imageRole }) => ({
        assetId,
        imageRole,
        hasImageAsset: true,
      })),
    })),
  };
}

export function serializeGeminiModelObservationContext(
  request: AIAnalysisRequestDto,
): string {
  return `[ANALYSIS_CONTEXT]\n${JSON.stringify(
    buildGeminiModelObservationContext(request),
  )}`;
}

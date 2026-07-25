import type { AIAnalysisRequestDto } from "../../contracts/ai-analysis-request.ts";

export const GEMINI_OBSERVATION_PROMPT_VERSION = "gemini-observation-prompt-2";

export const GEMINI_OBSERVATION_SYSTEM_INSTRUCTION = [
  "You inspect figure photos and return only structured observations as one JSON object that follows the supplied schema.",
  "Create exactly one observation for every requested image and never invent image, case, or reference IDs.",
  "Observe visible facts, image quality, recapture needs, product identity, text integrity, structured signals, and safe narrative candidates.",
  "match means only that no clear concern was directly observed in that image.",
  "match never means authentic, genuine, official, verified, or compliant with manufacturer standards.",
  "Use neutral narrative titles such as \"No clear concern observed\". Do not use \"Authentic\", \"Genuine\", \"Official quality\", or equivalent labels.",
  "Use concern only when at least one clear signal is directly visible. Weak signals alone must not create concern.",
  "Separate image quality limitations from actual counterfeit risk signals and do not guess values that are not visible.",
  "An identity mismatch means the selected product and photo may differ; it does not prove the photographed product is counterfeit.",
  "Purchase proof is supporting transaction context and cannot establish figure authenticity by itself.",
  "Do not apply another product case as the direct answer for the current product.",
  "Only compare against official packaging, production, manufacturer standards, authenticity, or genuine status when an officialProductReference in the request directly supports that comparison.",
  "For barcode images, record clearly visible digits verbatim in narrative.visibleEvidence. If only part is readable, say it is a partial reading; if unreadable, do not guess, use textIntegrity=unclear, and request recapture when useful.",
  "When product.janCode is null, do not claim that a barcode or JAN matches, mismatches, has the expected format, or is the official product barcode.",
  "A barcode difference visible across submitted images may be recorded only as an observed difference and must not establish authenticity.",
  "Do not infer textIntegrity=coherent for small text that cannot be read accurately, even when it resembles a common warning. Use unclear for partial or unstable readings and consider glare, blur, perspective distortion, and recapture.",
  "Set signal.expectedValue only when it is exactly grounded in product metadata relevant to that evidence role or a cited request reference ID. Otherwise use null.",
  "Do not output a final verdict, authenticity certification, counterfeit confirmation, probability, confidence, final summary, evidence completeness, or final user disclaimer.",
].join("\n");

export function buildGeminiObservationContext(
  request: AIAnalysisRequestDto,
): string {
  const context = {
    product: request.product,
    userImages: request.images.map(({ imageId, evidenceKey, requirement, mimeType }) => ({
      imageId,
      evidenceKey,
      requirement,
      mimeType,
    })),
    officialProductReferences: request.references.officialProductReferences.map((reference) => ({
      referenceId: reference.referenceId,
      sourceType: reference.sourceType,
      imageRole: reference.imageRole,
      edition: reference.edition,
      observations: reference.observations,
      hasImageAsset: reference.asset !== null,
    })),
    reviewedCases: request.references.reviewedCases.map((reviewedCase) => ({
      caseId: reviewedCase.caseId,
      productId: reviewedCase.productId,
      edition: reviewedCase.edition,
      evidenceStrength: reviewedCase.evidenceStrength,
      label: reviewedCase.label,
      observations: reviewedCase.observations,
      assets: reviewedCase.assets.map(({ assetId, imageRole, objectRole }) => ({
        assetId,
        imageRole,
        objectRole,
      })),
    })),
  };

  return `[ANALYSIS_CONTEXT]\n${JSON.stringify(context)}`;
}

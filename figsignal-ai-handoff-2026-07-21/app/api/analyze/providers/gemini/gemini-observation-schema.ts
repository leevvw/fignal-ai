import {
  IDENTITY_CHECK_STATUS_VALUES,
  IMAGE_QUALITY_ISSUE_VALUES,
  OBSERVATION_STATUS_VALUES,
  SIGNAL_SEVERITY_VALUES,
  TEXT_INTEGRITY_VALUES,
} from "../../contracts/common.ts";
import type { AIAnalysisRequestDto } from "../../contracts/ai-analysis-request.ts";
import { REFERENCE_SIMILARITY_VALUES } from "../../contracts/ai-observation-response.ts";

const nullableStringSchema = {
  anyOf: [{ type: "string" }, { type: "null" }],
};

function strictObject(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return {
    type: "object",
    additionalProperties: false,
    properties,
    required,
  };
}

export function buildGeminiObservationSchema(request: AIAnalysisRequestDto) {
  const imageIds = request.images.map((image) => image.imageId);
  const allowedReferenceIds = [
    ...request.references.officialProductReferences.map((reference) => reference.referenceId),
    ...request.references.reviewedCases.map((reviewedCase) => reviewedCase.caseId),
  ];
  const caseIds = request.references.reviewedCases.map((reviewedCase) => reviewedCase.caseId);

  const referenceIdsSchema = allowedReferenceIds.length > 0
    ? { type: "array", items: { type: "string", enum: allowedReferenceIds } }
    : { type: "array", maxItems: 0, items: { type: "string" } };

  const regionSchema = {
    anyOf: [
      strictObject({
        x: { type: "number", minimum: 0, maximum: 1 },
        y: { type: "number", minimum: 0, maximum: 1 },
        width: { type: "number", minimum: 0, maximum: 1 },
        height: { type: "number", minimum: 0, maximum: 1 },
      }),
      { type: "null" },
    ],
  };

  const signalSchema = strictObject({
    signalCode: { type: "string" },
    severity: { type: "string", enum: SIGNAL_SEVERITY_VALUES },
    region: regionSchema,
    observedValue: nullableStringSchema,
    expectedValue: nullableStringSchema,
    referenceIds: referenceIdsSchema,
    modelScore: { anyOf: [{ type: "number", minimum: 0, maximum: 1 }, { type: "null" }] },
  });

  const observationBase = {
    status: { type: "string", enum: OBSERVATION_STATUS_VALUES },
    quality: strictObject({
      readable: { type: "boolean" },
      issues: {
        type: "array",
        minItems: 1,
        items: { type: "string", enum: IMAGE_QUALITY_ISSUE_VALUES },
      },
      recaptureNeeded: { type: "boolean" },
    }),
    identityCheck: strictObject({
      status: { type: "string", enum: IDENTITY_CHECK_STATUS_VALUES },
      observedProductNumber: nullableStringSchema,
      observedProductName: nullableStringSchema,
      reason: { type: "string" },
    }),
    textIntegrity: { type: "string", enum: TEXT_INTEGRITY_VALUES },
    signals: { type: "array", items: signalSchema },
    narrative: strictObject({
      title: { type: "string" },
      visibleEvidence: { type: "string" },
      reason: { type: "string" },
      userAction: nullableStringSchema,
    }),
  };

  const observationVariants = request.images.map((image) => strictObject({
    imageId: { type: "string", enum: [image.imageId] },
    evidenceKey: { type: "string", enum: [image.evidenceKey] },
    ...observationBase,
  }));

  const referenceMatchSchema = strictObject({
    caseId: caseIds.length > 0
      ? { type: "string", enum: caseIds }
      : { type: "string" },
    similarity: { type: "string", enum: REFERENCE_SIMILARITY_VALUES },
    imageIds: {
      type: "array",
      minItems: 1,
      items: { type: "string", enum: imageIds },
    },
    signalCodes: {
      type: "array",
      minItems: 1,
      items: { type: "string" },
    },
    reason: { type: "string" },
  });

  return strictObject({
    observations: {
      type: "array",
      minItems: request.images.length,
      maxItems: request.images.length,
      items: { oneOf: observationVariants },
    },
    referenceMatches: {
      type: "array",
      ...(caseIds.length === 0 ? { maxItems: 0 } : { maxItems: caseIds.length }),
      items: referenceMatchSchema,
    },
  });
}

import {
  IMAGE_QUALITY_ISSUE_VALUES,
  TEXT_INTEGRITY_VALUES,
  type EvidenceKey,
} from "../../contracts/common.ts";
import type {
  AIAnalysisRequestDto,
} from "../../contracts/ai-analysis-request.ts";
import {
  isTextApplicableEvidenceKey,
} from "../../contracts/observation-policy-registry.ts";
import {
  REFERENCE_SIMILARITY_VALUES,
} from "../../contracts/ai-observation-response.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
  MODEL_TEXT_READING_DEFINITIONS,
} from "../ai-model-observation-registry.ts";

function strictObject(
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) {
  return {
    type: "object",
    additionalProperties: false,
    properties,
    required,
  };
}

const nullableStringSchema = {
  anyOf: [{ type: "string" }, { type: "null" }],
};

function regionSchema() {
  return {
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
}

function allowedReferenceIds(request: AIAnalysisRequestDto): string[] {
  return [
    ...request.references.officialProductReferences.map(
      ({ referenceId }) => referenceId,
    ),
    ...request.references.reviewedCases.map(({ caseId }) => caseId),
  ];
}

function referenceIdsSchema(referenceIds: readonly string[]) {
  return referenceIds.length > 0
    ? {
        type: "array",
        items: { type: "string", enum: referenceIds },
      }
    : {
        type: "array",
        maxItems: 0,
        items: { type: "string" },
      };
}

function uniqueValues<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function requestedTextReadingDefinitions(evidenceKeys: readonly EvidenceKey[]) {
  return MODEL_TEXT_READING_DEFINITIONS.filter(({ allowedEvidenceKeys }) =>
    evidenceKeys.some((evidenceKey) =>
      (allowedEvidenceKeys as readonly EvidenceKey[]).includes(evidenceKey)
    )
  );
}

function textReadingsSchema(evidenceKeys: readonly EvidenceKey[]) {
  const definitions = requestedTextReadingDefinitions(evidenceKeys);
  const kinds = definitions.map(({ kind }) => kind);
  const completenessValues = uniqueValues(
    definitions.flatMap(({ allowedCompleteness }) => allowedCompleteness),
  );
  return {
    type: "array",
    ...(definitions.length === 0 ? { maxItems: 0 } : {}),
    items: strictObject({
      kind: definitions.length > 0
        ? { type: "string", enum: kinds }
        : { type: "string" },
      value: { type: "string" },
      completeness: completenessValues.length > 0
        ? { type: "string", enum: completenessValues }
        : { type: "string" },
      region: regionSchema(),
    }),
  };
}

function requestedSignalDefinitions(evidenceKeys: readonly EvidenceKey[]) {
  return MODEL_SIGNAL_DEFINITIONS.filter((definition) =>
    definition.origin === "model_candidate"
    && evidenceKeys.some((evidenceKey) =>
      (definition.allowedEvidenceKeys as readonly EvidenceKey[]).includes(
        evidenceKey,
      )
    )
  );
}

function signalsSchema(
  evidenceKeys: readonly EvidenceKey[],
  referenceIds: readonly string[],
) {
  const definitions = requestedSignalDefinitions(evidenceKeys);
  const codes = definitions.map(({ code }) => code);
  const severities = uniqueValues(
    definitions.flatMap(({ allowedSeverities }) => allowedSeverities),
  );
  return {
    type: "array",
    ...(definitions.length === 0 ? { maxItems: 0 } : {}),
    items: strictObject({
      signalCode: definitions.length > 0
        ? { type: "string", enum: codes }
        : { type: "string" },
      severity: severities.length > 0
        ? { type: "string", enum: severities }
        : { type: "string" },
      region: regionSchema(),
      observedValue: nullableStringSchema,
      expectedValue: { type: "null" },
      referenceIds: referenceIdsSchema(referenceIds),
    }),
  };
}

function observationSchema(
  imageIds: readonly string[],
  evidenceKeys: readonly EvidenceKey[],
  referenceIds: readonly string[],
) {
  const textIntegrityValues = TEXT_INTEGRITY_VALUES.filter((value) =>
    evidenceKeys.some((evidenceKey) =>
      isTextApplicableEvidenceKey(evidenceKey)
        ? value !== "not_applicable"
        : value === "not_applicable"
    )
  );

  return strictObject({
    imageId: { type: "string", enum: imageIds },
    evidenceKey: { type: "string", enum: evidenceKeys },
    quality: strictObject({
      readable: { type: "boolean" },
      issues: {
        type: "array",
        minItems: 1,
        items: { type: "string", enum: IMAGE_QUALITY_ISSUE_VALUES },
      },
    }),
    identity: strictObject({
      observedProductNumber: nullableStringSchema,
      observedProductName: nullableStringSchema,
    }),
    textIntegrity: { type: "string", enum: textIntegrityValues },
    textReadings: textReadingsSchema(evidenceKeys),
    signals: signalsSchema(evidenceKeys, referenceIds),
  });
}

export function buildGeminiModelObservationSchema(
  request: AIAnalysisRequestDto,
): unknown {
  const imageIds = request.images.map(({ imageId }) => imageId);
  const evidenceKeys = request.images.map(({ evidenceKey }) => evidenceKey);
  const referenceIds = allowedReferenceIds(request);
  const caseIds = request.references.reviewedCases.map(({ caseId }) => caseId);
  const observation = observationSchema(
    imageIds,
    evidenceKeys,
    referenceIds,
  );
  const modelCandidateCodes = requestedSignalDefinitions(evidenceKeys).map(
    ({ code }) => code,
  );
  const referenceMatch = strictObject({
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
      items: modelCandidateCodes.length > 0
        ? { type: "string", enum: modelCandidateCodes }
        : { type: "string" },
    },
  });

  return strictObject({
    observations: {
      type: "array",
      minItems: request.images.length,
      maxItems: request.images.length,
      items: observation,
    },
    referenceMatches: {
      type: "array",
      ...(caseIds.length === 0 || modelCandidateCodes.length === 0
        ? { maxItems: 0 }
        : { maxItems: caseIds.length }),
      items: referenceMatch,
    },
  });
}

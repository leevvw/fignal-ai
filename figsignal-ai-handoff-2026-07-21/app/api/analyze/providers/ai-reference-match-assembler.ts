import {
  REFERENCE_SIMILARITY_VALUES,
  type AIImageObservation,
  type AIReferenceMatch,
  type ReferenceSimilarity,
} from "../contracts/ai-observation-response.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
} from "./ai-model-observation-registry.ts";
import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";

export const REFERENCE_MATCH_REASON_TEMPLATES = {
  high: "연결된 관찰 특징과 검토된 사례 사이의 유사도가 높게 분류되었습니다. 이 비교만으로 정품 또는 가품을 확정할 수 없습니다.",
  medium: "연결된 관찰 특징과 검토된 사례 사이에 일부 유사성이 확인되었습니다. 다른 사진과 근거를 함께 확인해야 합니다.",
  low: "연결된 관찰 특징과 검토된 사례 사이의 유사성은 제한적입니다. 이 비교를 단독 판정 근거로 사용하지 않습니다.",
} as const satisfies Record<ReferenceSimilarity, string>;

const REFERENCE_MATCH_ASSEMBLER_RELATION_ERROR =
  "AI reference match assembler input relationships are invalid.";
const REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR =
  "AI reference match assembler configuration is invalid.";

function indexExactObservationRelationship(
  imageIds: readonly string[],
  observations: readonly AIImageObservation[],
): ReadonlyMap<string, AIImageObservation> {
  if (observations.length !== imageIds.length) {
    throw new Error(REFERENCE_MATCH_ASSEMBLER_RELATION_ERROR);
  }
  const expected = new Set(imageIds);
  const indexed = new Map<string, AIImageObservation>();
  for (const observation of observations) {
    if (
      !expected.has(observation.imageId)
      || indexed.has(observation.imageId)
    ) {
      throw new Error(REFERENCE_MATCH_ASSEMBLER_RELATION_ERROR);
    }
    indexed.set(observation.imageId, observation);
  }
  if (indexed.size !== expected.size) {
    throw new Error(REFERENCE_MATCH_ASSEMBLER_RELATION_ERROR);
  }
  return indexed;
}

function hasDuplicates(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

function assertConfiguration(): ReadonlyMap<string, "model_candidate" | "server_derived"> {
  const signalOrigins = new Map<string, "model_candidate" | "server_derived">();
  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    if (signalOrigins.has(definition.code)) {
      throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
    }
    signalOrigins.set(definition.code, definition.origin);
  }
  if (
    !REFERENCE_SIMILARITY_VALUES.every((similarity) =>
      Object.hasOwn(REFERENCE_MATCH_REASON_TEMPLATES, similarity)
    )
  ) {
    throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
  }
  return signalOrigins;
}

export function assembleAIReferenceMatches(
  payload: AIModelObservationPayload,
  observations: readonly AIImageObservation[],
): AIReferenceMatch[] {
  const signalOrigins = assertConfiguration();
  const payloadImageIds = payload.observations.map(({ imageId }) => imageId);
  const observationsByImageId = indexExactObservationRelationship(
    payloadImageIds,
    observations,
  );
  const seenCaseIds = new Set<string>();

  return payload.referenceMatches.map((match) => {
    if (
      match.imageIds.length === 0
      || match.signalCodes.length === 0
      || hasDuplicates(match.imageIds)
      || hasDuplicates(match.signalCodes)
      || seenCaseIds.has(match.caseId)
      || match.imageIds.some((imageId) => !observationsByImageId.has(imageId))
    ) {
      throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
    }
    seenCaseIds.add(match.caseId);

    for (const signalCode of match.signalCodes) {
      if (signalOrigins.get(signalCode) !== "model_candidate") {
        throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
      }
      const directlyLinked = match.imageIds.some((imageId) =>
        observationsByImageId.get(imageId)?.signals.some((signal) =>
          signal.signalCode === signalCode
          && signal.referenceIds.includes(match.caseId)
        ) ?? false
      );
      if (!directlyLinked) {
        throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
      }
    }

    const reason = REFERENCE_MATCH_REASON_TEMPLATES[match.similarity];
    if (!reason) throw new Error(REFERENCE_MATCH_ASSEMBLER_CONFIGURATION_ERROR);
    return {
      caseId: match.caseId,
      similarity: match.similarity,
      imageIds: [...match.imageIds],
      signalCodes: [...match.signalCodes],
      reason,
    };
  });
}

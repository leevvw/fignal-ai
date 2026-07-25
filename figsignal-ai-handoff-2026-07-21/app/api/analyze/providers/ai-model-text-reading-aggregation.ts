import type {
  EvidenceKey,
} from "../contracts/common.ts";
import type {
  AIModelObservationPayload,
  AIModelTextReading,
} from "./ai-model-observation-payload.ts";
import {
  MODEL_TEXT_READING_DEFINITIONS,
  type ModelTextReadingCompleteness,
  type ModelTextReadingDefinition,
  type ModelTextReadingKind,
} from "./ai-model-observation-registry.ts";
import {
  normalizeAIModelTextReadingValue,
} from "./ai-model-observation-normalization.ts";

export type AIModelTextReadingAggregationRule = {
  allowedEvidenceKeys: readonly EvidenceKey[];
  readingKind: ModelTextReadingKind;
  requiredCompleteness: ModelTextReadingCompleteness;
};

export type DistinctCompleteTextReading = {
  normalizedValue: string;
  representative: AIModelTextReading;
};

export type DistinctCompleteTextReadingsForImage = {
  imageId: string;
  values: DistinctCompleteTextReading[];
};

const textReadingDefinitionByKind = new Map<string, ModelTextReadingDefinition>(
  MODEL_TEXT_READING_DEFINITIONS.map((definition) =>
    [definition.kind, definition] as const
  ),
);

function aggregationKey(rule: AIModelTextReadingAggregationRule): string {
  const readingDefinition = textReadingDefinitionByKind.get(rule.readingKind);
  return [
    rule.readingKind,
    rule.requiredCompleteness,
    readingDefinition?.normalization ?? "",
    rule.allowedEvidenceKeys.join(","),
  ].join("\u0000");
}

export function aggregateDistinctCompleteTextReadings(
  payload: AIModelObservationPayload,
  rule: AIModelTextReadingAggregationRule,
): DistinctCompleteTextReadingsForImage[] {
  const readingDefinition = textReadingDefinitionByKind.get(rule.readingKind);
  const allowedEvidenceKeys = new Set<string>(rule.allowedEvidenceKeys);

  return payload.observations.map((observation) => {
    const values: DistinctCompleteTextReading[] = [];
    if (
      !readingDefinition
      || !allowedEvidenceKeys.has(observation.evidenceKey)
    ) {
      return { imageId: observation.imageId, values };
    }

    const seenValues = new Set<string>();
    for (const reading of observation.textReadings) {
      if (
        reading.kind !== rule.readingKind
        || reading.completeness !== rule.requiredCompleteness
      ) {
        continue;
      }
      const normalizedValue = normalizeAIModelTextReadingValue(
        reading.value,
        readingDefinition.normalization,
      );
      if (seenValues.has(normalizedValue)) continue;
      seenValues.add(normalizedValue);
      values.push({ normalizedValue, representative: reading });
    }
    return { imageId: observation.imageId, values };
  });
}

export function createAIModelTextReadingAggregator(
  payload: AIModelObservationPayload,
): (
  rule: AIModelTextReadingAggregationRule,
) => DistinctCompleteTextReadingsForImage[] {
  const cache = new Map<string, DistinctCompleteTextReadingsForImage[]>();
  return (rule) => {
    const key = aggregationKey(rule);
    const cached = cache.get(key);
    if (cached) return cached;
    const aggregated = aggregateDistinctCompleteTextReadings(payload, rule);
    cache.set(key, aggregated);
    return aggregated;
  };
}

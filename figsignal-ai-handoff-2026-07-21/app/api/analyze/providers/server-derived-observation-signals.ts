import type {
  AIAnalysisRequestDto,
} from "../contracts/ai-analysis-request.ts";
import type {
  NormalizedImageRegion,
} from "../contracts/ai-observation-response.ts";
import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
  MODEL_TEXT_READING_DEFINITIONS,
  type ModelTextReadingKind,
  type ServerDerivedSignalCode,
} from "./ai-model-observation-registry.ts";
import {
  createAIModelTextReadingAggregator,
  type AIModelTextReadingAggregationRule,
  type DistinctCompleteTextReadingsForImage,
} from "./ai-model-text-reading-aggregation.ts";
import {
  normalizeAIModelTextReadingValue,
} from "./ai-model-observation-normalization.ts";

export type ServerDerivedObservationSignal = {
  signalCode: ServerDerivedSignalCode;
  severity: "clear";
  region: NormalizedImageRegion | null;
  observedValue: string | null;
  expectedValue: string | null;
  referenceIds: [];
  modelScore: null;
};

export type ServerDerivedSignalsForImage = {
  imageId: string;
  signals: ServerDerivedObservationSignal[];
};

export type AmbiguousReadingForImage = {
  imageId: string;
  kinds: ModelTextReadingKind[];
};

type ServerDerivedDefinition = Extract<
  (typeof MODEL_SIGNAL_DEFINITIONS)[number],
  { origin: "server_derived" }
>;

function aggregationRule(
  definition: ServerDerivedDefinition,
): AIModelTextReadingAggregationRule {
  return {
    allowedEvidenceKeys: definition.allowedEvidenceKeys,
    readingKind: definition.grounding.readingKind,
    requiredCompleteness: definition.grounding.requiredCompleteness,
  };
}

function deriveMetadataSignals(
  definition: Extract<
    ServerDerivedDefinition,
    { grounding: { type: "product_metadata" } }
  >,
  readingsByImage: readonly DistinctCompleteTextReadingsForImage[],
  request: AIAnalysisRequestDto,
): Map<string, ServerDerivedObservationSignal[]> {
  const signalsByImageId = new Map<string, ServerDerivedObservationSignal[]>();
  const metadataValue = request.product[definition.grounding.productField]?.trim();
  if (!metadataValue) return signalsByImageId;

  const readingDefinition = MODEL_TEXT_READING_DEFINITIONS.find(
    ({ kind }) => kind === definition.grounding.readingKind,
  );
  if (!readingDefinition) return signalsByImageId;
  const normalizedMetadata = normalizeAIModelTextReadingValue(
    metadataValue,
    readingDefinition.normalization,
  );

  for (const { imageId, values } of readingsByImage) {
    if (values.length !== 1) continue;
    const [{ normalizedValue, representative }] = values;
    if (normalizedValue === normalizedMetadata) continue;

    signalsByImageId.set(imageId, [{
      signalCode: definition.code,
      severity: definition.allowedSeverities[0],
      region: representative.region ? { ...representative.region } : null,
      observedValue: representative.value,
      expectedValue: metadataValue,
      referenceIds: [],
      modelScore: null,
    }]);
  }
  return signalsByImageId;
}

function deriveCrossImageSignals(
  definition: Extract<
    ServerDerivedDefinition,
    { grounding: { type: "cross_image" } }
  >,
  readingsByImage: readonly DistinctCompleteTextReadingsForImage[],
): Map<string, ServerDerivedObservationSignal[]> {
  const valuesByImage = readingsByImage.filter(({ values }) => values.length === 1);

  if (valuesByImage.length < definition.grounding.minimumImages) {
    return new Map();
  }
  const distinctValues = new Set(
    valuesByImage.map(({ values }) => values[0].normalizedValue),
  );
  if (distinctValues.size < 2) return new Map();

  return new Map(valuesByImage.map(({ imageId }) => [
    imageId,
    [{
      signalCode: definition.code,
      severity: definition.allowedSeverities[0],
      region: null,
      observedValue: null,
      expectedValue: null,
      referenceIds: [],
      modelScore: null,
    }],
  ]));
}

export function findAmbiguousCompleteReadings(
  payload: AIModelObservationPayload,
): AmbiguousReadingForImage[] {
  const aggregate = createAIModelTextReadingAggregator(payload);
  const result = payload.observations.map(({ imageId }) => ({
    imageId,
    kinds: [] as ModelTextReadingKind[],
  }));
  const resultByImageId = new Map(
    result.map((entry) => [entry.imageId, entry] as const),
  );

  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    if (definition.origin !== "server_derived") continue;
    for (const { imageId, values } of aggregate(aggregationRule(definition))) {
      if (values.length < 2) continue;
      const kinds = resultByImageId.get(imageId)?.kinds;
      const kind = definition.grounding.readingKind;
      if (kinds && !kinds.includes(kind)) kinds.push(kind);
    }
  }
  return result;
}

export function deriveServerObservationSignals(
  payload: AIModelObservationPayload,
  request: AIAnalysisRequestDto,
): ServerDerivedSignalsForImage[] {
  const result = payload.observations.map(({ imageId }) => ({
    imageId,
    signals: [] as ServerDerivedObservationSignal[],
  }));
  const resultByImageId = new Map(
    result.map((entry) => [entry.imageId, entry] as const),
  );
  const aggregate = createAIModelTextReadingAggregator(payload);

  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    if (definition.origin !== "server_derived") continue;
    const readingsByImage = aggregate(aggregationRule(definition));
    const derived = definition.grounding.type === "product_metadata"
      ? deriveMetadataSignals(definition, readingsByImage, request)
      : deriveCrossImageSignals(definition, readingsByImage);

    for (const observation of payload.observations) {
      const signals = derived.get(observation.imageId);
      if (signals) resultByImageId.get(observation.imageId)?.signals.push(...signals);
    }
  }
  return result;
}

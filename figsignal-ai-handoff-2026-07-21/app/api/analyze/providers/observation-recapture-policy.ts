import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import {
  MODEL_TEXT_READING_DEFINITIONS,
} from "./ai-model-observation-registry.ts";
import {
  aggregateDistinctCompleteTextReadings,
} from "./ai-model-text-reading-aggregation.ts";

export type ObservationRecaptureDecision = {
  imageId: string;
  recaptureNeeded: boolean;
};

const barcodeJanDefinition = MODEL_TEXT_READING_DEFINITIONS.find(
  ({ kind }) => kind === "jan_code",
);

function barcodeTaskFitnessByImageId(
  payload: AIModelObservationPayload,
): ReadonlyMap<string, boolean> {
  if (!barcodeJanDefinition) {
    throw new Error("Observation recapture policy configuration is invalid.");
  }

  return new Map(
    aggregateDistinctCompleteTextReadings(payload, {
      allowedEvidenceKeys: ["barcode"],
      readingKind: barcodeJanDefinition.kind,
      requiredCompleteness: "complete",
    }).map(({ imageId, values }) => [imageId, values.length === 1] as const),
  );
}

export function deriveObservationRecaptureDecisions(
  payload: AIModelObservationPayload,
): ObservationRecaptureDecision[] {
  const barcodeTaskFitness = barcodeTaskFitnessByImageId(payload);

  return payload.observations.map((observation) => ({
    imageId: observation.imageId,
    recaptureNeeded: !observation.quality.readable
      || observation.quality.issues.some((issue) => issue !== "none")
      || (
        observation.evidenceKey === "barcode"
        && barcodeTaskFitness.get(observation.imageId) !== true
      ),
  }));
}

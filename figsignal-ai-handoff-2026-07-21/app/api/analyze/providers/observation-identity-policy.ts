import type {
  AIAnalysisRequestDto,
} from "../contracts/ai-analysis-request.ts";
import type {
  IdentityCheckStatus,
} from "../contracts/common.ts";
import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import {
  MODEL_TEXT_READING_DEFINITIONS,
  type ModelTextReadingKind,
} from "./ai-model-observation-registry.ts";
import {
  createAIModelTextReadingAggregator,
  type AIModelTextReadingAggregationRule,
  type DistinctCompleteTextReadingsForImage,
} from "./ai-model-text-reading-aggregation.ts";
import {
  normalizeAIModelTextReadingValue,
} from "./ai-model-observation-normalization.ts";
import type {
  AmbiguousReadingForImage,
  ServerDerivedSignalsForImage,
} from "./server-derived-observation-signals.ts";

export type ObservationIdentityDecision = {
  imageId: string;
  status: IdentityCheckStatus;
  observedProductNumber: string | null;
  observedProductName: string | null;
};

const IDENTITY_POLICY_RELATION_ERROR =
  "Identity policy input relationships are invalid.";
const IDENTITY_POLICY_CONFIGURATION_ERROR =
  "Identity policy configuration is invalid.";

function aggregationRule(
  readingKind: Extract<ModelTextReadingKind, "product_number" | "jan_code">,
): AIModelTextReadingAggregationRule {
  const definition = MODEL_TEXT_READING_DEFINITIONS.find(
    ({ kind }) => kind === readingKind,
  );
  if (!definition) throw new Error(IDENTITY_POLICY_CONFIGURATION_ERROR);
  return {
    allowedEvidenceKeys: definition.allowedEvidenceKeys,
    readingKind,
    requiredCompleteness: "complete",
  };
}

function assertExactImageRelationship(
  imageIds: readonly string[],
  entries: readonly { imageId: string }[],
): void {
  if (entries.length !== imageIds.length) {
    throw new Error(IDENTITY_POLICY_RELATION_ERROR);
  }
  const expected = new Set(imageIds);
  const seen = new Set<string>();
  for (const { imageId } of entries) {
    if (!expected.has(imageId) || seen.has(imageId)) {
      throw new Error(IDENTITY_POLICY_RELATION_ERROR);
    }
    seen.add(imageId);
  }
  if (seen.size !== expected.size) {
    throw new Error(IDENTITY_POLICY_RELATION_ERROR);
  }
}

function normalizeIdentityName(value: string): string {
  return normalizeAIModelTextReadingValue(
    value.trim(),
    "casefold_whitespace",
  ).trim();
}

function knownIdentityNames(request: AIAnalysisRequestDto): Set<string> {
  const candidates = [
    request.product.name,
    ...Object.values(request.product.localizedNames),
    request.product.characterName,
  ];
  return new Set(candidates.flatMap((candidate) => {
    if (typeof candidate !== "string" || candidate.trim().length === 0) return [];
    return [normalizeIdentityName(candidate)];
  }));
}

function singleReadingMatchesMetadata(
  readings: DistinctCompleteTextReadingsForImage,
  metadata: string | null,
  normalization: "jan_digits" | "casefold_whitespace",
): boolean {
  const normalizedMetadata = metadata?.trim();
  return readings.values.length === 1
    && typeof normalizedMetadata === "string"
    && normalizedMetadata.length > 0
    && readings.values[0].normalizedValue === normalizeAIModelTextReadingValue(
      normalizedMetadata,
      normalization,
    );
}

export function deriveObservationIdentityDecisions(
  payload: AIModelObservationPayload,
  request: AIAnalysisRequestDto,
  derivedSignals: readonly ServerDerivedSignalsForImage[],
  ambiguities: readonly AmbiguousReadingForImage[],
): ObservationIdentityDecision[] {
  const imageIds = payload.observations.map(({ imageId }) => imageId);
  assertExactImageRelationship(imageIds, derivedSignals);
  assertExactImageRelationship(imageIds, ambiguities);

  const signalsByImageId = new Map(
    derivedSignals.map((entry) => [entry.imageId, entry.signals] as const),
  );
  const ambiguitiesByImageId = new Map(
    ambiguities.map((entry) => [entry.imageId, entry.kinds] as const),
  );
  const aggregate = createAIModelTextReadingAggregator(payload);
  const productNumbersByImageId = new Map(
    aggregate(aggregationRule("product_number"))
      .map((entry) => [entry.imageId, entry] as const),
  );
  const janCodesByImageId = new Map(
    aggregate(aggregationRule("jan_code"))
      .map((entry) => [entry.imageId, entry] as const),
  );
  const knownNames = knownIdentityNames(request);

  return payload.observations.map((observation) => {
    const derived = signalsByImageId.get(observation.imageId) ?? [];
    const ambiguityKinds = ambiguitiesByImageId.get(observation.imageId) ?? [];
    const productNumbers = productNumbersByImageId.get(observation.imageId);
    const janCodes = janCodesByImageId.get(observation.imageId);
    if (!productNumbers || !janCodes) {
      throw new Error(IDENTITY_POLICY_RELATION_ERROR);
    }

    const hasMetadataMismatch = derived.some(({ signalCode }) =>
      signalCode === "product_number_mismatch"
      || signalCode === "jan_mismatch"
    );
    const hasCrossImageConflict = derived.some(({ signalCode }) =>
      signalCode === "cross_image_barcode_conflict"
    );
    const hasAmbiguity = productNumbers.values.length > 1
      || janCodes.values.length > 1
      || ambiguityKinds.includes("product_number")
      || ambiguityKinds.includes("jan_code");

    const productNumberMatches = singleReadingMatchesMetadata(
      productNumbers,
      request.product.nendoroidNumber,
      "casefold_whitespace",
    );
    const janMatches = singleReadingMatchesMetadata(
      janCodes,
      request.product.janCode,
      "jan_digits",
    );
    const observedProductName = observation.identity.observedProductName;
    const nameMatches = observedProductName !== null
      && knownNames.has(normalizeIdentityName(observedProductName));

    let status: IdentityCheckStatus = "unclear";
    if (hasMetadataMismatch) {
      status = "mismatch";
    } else if (!hasAmbiguity && !hasCrossImageConflict && (
      productNumberMatches
      || janMatches
      || nameMatches
    )) {
      status = "match";
    }

    const observedProductNumber = productNumbers.values.length > 1
      ? null
      : productNumbers.values.length === 1
      ? productNumbers.values[0].representative.value
      : observation.identity.observedProductNumber;

    return {
      imageId: observation.imageId,
      status,
      observedProductNumber,
      observedProductName,
    };
  });
}

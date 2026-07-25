import type {
  ObservationStatus,
} from "../contracts/common.ts";
import {
  isIdentityCoreEvidenceKey,
  isTextApplicableEvidenceKey,
} from "../contracts/observation-policy-registry.ts";
import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import type {
  ObservationIdentityDecision,
} from "./observation-identity-policy.ts";
import type {
  ObservationRecaptureDecision,
} from "./observation-recapture-policy.ts";
import type {
  ServerDerivedSignalsForImage,
} from "./server-derived-observation-signals.ts";

export type ObservationStatusDecision = {
  imageId: string;
  status: ObservationStatus;
};

const STATUS_POLICY_RELATION_ERROR =
  "Observation status policy input relationships are invalid.";

function indexExactImageRelationship<T extends { imageId: string }>(
  imageIds: readonly string[],
  entries: readonly T[],
): ReadonlyMap<string, T> {
  if (entries.length !== imageIds.length) {
    throw new Error(STATUS_POLICY_RELATION_ERROR);
  }

  const expected = new Set(imageIds);
  const indexed = new Map<string, T>();
  for (const entry of entries) {
    if (!expected.has(entry.imageId) || indexed.has(entry.imageId)) {
      throw new Error(STATUS_POLICY_RELATION_ERROR);
    }
    indexed.set(entry.imageId, entry);
  }
  if (indexed.size !== expected.size) {
    throw new Error(STATUS_POLICY_RELATION_ERROR);
  }
  return indexed;
}

function hasClearSeverity(
  signals: readonly { severity: string }[],
): boolean {
  return signals.some(({ severity }) => severity === "clear");
}

export function deriveObservationStatusDecisions(
  payload: AIModelObservationPayload,
  derivedSignals: readonly ServerDerivedSignalsForImage[],
  identityDecisions: readonly ObservationIdentityDecision[],
  recaptureDecisions: readonly ObservationRecaptureDecision[],
): ObservationStatusDecision[] {
  const imageIds = payload.observations.map(({ imageId }) => imageId);
  const derivedByImageId = indexExactImageRelationship(imageIds, derivedSignals);
  const identityByImageId = indexExactImageRelationship(imageIds, identityDecisions);
  const recaptureByImageId = indexExactImageRelationship(imageIds, recaptureDecisions);

  return payload.observations.map((observation) => {
    const derived = derivedByImageId.get(observation.imageId);
    const identity = identityByImageId.get(observation.imageId);
    const recapture = recaptureByImageId.get(observation.imageId);
    if (!derived || !identity || !recapture) {
      throw new Error(STATUS_POLICY_RELATION_ERROR);
    }

    const hasClearSignal = hasClearSeverity(observation.signals)
      || hasClearSeverity(derived.signals);
    const hasGarbledApplicableText = isTextApplicableEvidenceKey(
      observation.evidenceKey,
    ) && observation.textIntegrity === "garbled";

    let status: ObservationStatus;
    if (
      hasClearSignal
      || identity.status === "mismatch"
      || hasGarbledApplicableText
    ) {
      status = "concern";
    } else if (
      !observation.quality.readable
      || recapture.recaptureNeeded
      || (
        isTextApplicableEvidenceKey(observation.evidenceKey)
        && observation.textIntegrity === "unclear"
      )
      || (
        isIdentityCoreEvidenceKey(observation.evidenceKey)
        && identity.status === "unclear"
      )
    ) {
      status = "unclear";
    } else {
      status = "match";
    }

    return { imageId: observation.imageId, status };
  });
}

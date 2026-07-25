import type {
  AIImageObservation,
  AIObservationSignal,
} from "../contracts/ai-observation-response.ts";
import type {
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import type {
  ObservationIdentityDecision,
} from "./observation-identity-policy.ts";
import type {
  ObservationNarrativeComposition,
} from "./observation-narrative-composer.ts";
import type {
  ObservationRecaptureDecision,
} from "./observation-recapture-policy.ts";
import type {
  AssembledObservationSignals,
} from "./observation-signal-assembler.ts";
import type {
  ObservationStatusDecision,
} from "./observation-status-policy.ts";

const AI_IMAGE_OBSERVATION_ASSEMBLER_RELATION_ERROR =
  "AI image observation assembler input relationships are invalid.";

function indexExactImageRelationship<T extends { imageId: string }>(
  imageIds: readonly string[],
  entries: readonly T[],
): ReadonlyMap<string, T> {
  if (entries.length !== imageIds.length) {
    throw new Error(AI_IMAGE_OBSERVATION_ASSEMBLER_RELATION_ERROR);
  }
  const expected = new Set(imageIds);
  const indexed = new Map<string, T>();
  for (const entry of entries) {
    if (!expected.has(entry.imageId) || indexed.has(entry.imageId)) {
      throw new Error(AI_IMAGE_OBSERVATION_ASSEMBLER_RELATION_ERROR);
    }
    indexed.set(entry.imageId, entry);
  }
  if (indexed.size !== expected.size) {
    throw new Error(AI_IMAGE_OBSERVATION_ASSEMBLER_RELATION_ERROR);
  }
  return indexed;
}

function copySignal(signal: AIObservationSignal): AIObservationSignal {
  return {
    signalCode: signal.signalCode,
    severity: signal.severity,
    region: signal.region ? { ...signal.region } : null,
    observedValue: signal.observedValue,
    expectedValue: signal.expectedValue,
    referenceIds: [...signal.referenceIds],
    modelScore: signal.modelScore,
  };
}

export function assembleAIImageObservations(
  payload: AIModelObservationPayload,
  assembledSignals: readonly AssembledObservationSignals[],
  identityDecisions: readonly ObservationIdentityDecision[],
  recaptureDecisions: readonly ObservationRecaptureDecision[],
  statusDecisions: readonly ObservationStatusDecision[],
  narratives: readonly ObservationNarrativeComposition[],
): AIImageObservation[] {
  const imageIds = payload.observations.map(({ imageId }) => imageId);
  const signalsByImageId = indexExactImageRelationship(imageIds, assembledSignals);
  const identityByImageId = indexExactImageRelationship(imageIds, identityDecisions);
  const recaptureByImageId = indexExactImageRelationship(imageIds, recaptureDecisions);
  const statusByImageId = indexExactImageRelationship(imageIds, statusDecisions);
  const narrativeByImageId = indexExactImageRelationship(imageIds, narratives);

  return payload.observations.map((observation) => {
    const signals = signalsByImageId.get(observation.imageId);
    const identity = identityByImageId.get(observation.imageId);
    const recapture = recaptureByImageId.get(observation.imageId);
    const status = statusByImageId.get(observation.imageId);
    const composition = narrativeByImageId.get(observation.imageId);
    if (!signals || !identity || !recapture || !status || !composition) {
      throw new Error(AI_IMAGE_OBSERVATION_ASSEMBLER_RELATION_ERROR);
    }

    return {
      imageId: observation.imageId,
      evidenceKey: observation.evidenceKey,
      status: status.status,
      quality: {
        readable: observation.quality.readable,
        issues: [...observation.quality.issues],
        recaptureNeeded: recapture.recaptureNeeded,
      },
      identityCheck: {
        status: identity.status,
        observedProductNumber: identity.observedProductNumber,
        observedProductName: identity.observedProductName,
        reason: composition.identityReason,
      },
      textIntegrity: observation.textIntegrity,
      signals: signals.signals.map(copySignal),
      narrative: {
        title: composition.narrative.title,
        visibleEvidence: composition.narrative.visibleEvidence,
        reason: composition.narrative.reason,
        userAction: composition.narrative.userAction,
      },
    };
  });
}

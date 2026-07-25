import type {
  AIObservationNarrative,
} from "../contracts/ai-observation-response.ts";
import {
  EVIDENCE_KEYS,
  IDENTITY_CHECK_STATUS_VALUES,
  OBSERVATION_STATUS_VALUES,
} from "../contracts/common.ts";
import {
  isIdentityCoreEvidenceKey,
  isTextApplicableEvidenceKey,
} from "../contracts/observation-policy-registry.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
} from "./ai-model-observation-registry.ts";
import type {
  AIModelImageObservation,
  AIModelObservationPayload,
} from "./ai-model-observation-payload.ts";
import {
  CONCERN_REVIEW_ACTION,
  CORE_IDENTITY_UNCLEAR_ACTION,
  GARBLED_TEXT_VISIBLE_EVIDENCE,
  IDENTITY_MISMATCH_VISIBLE_EVIDENCE,
  IDENTITY_REASON_TEMPLATES,
  IDENTITY_UNCLEAR_VISIBLE_EVIDENCE,
  MATCH_CANDIDATE_REVIEW_ACTION,
  MATCH_VISIBLE_EVIDENCE_FALLBACK,
  NON_CORE_UNCLEAR_ACTION,
  OBSERVATION_REASON_TEMPLATES,
  OBSERVATION_TITLE_TEMPLATES,
  QUALITY_LIMIT_VISIBLE_EVIDENCE,
  RECAPTURE_ACTION_TEMPLATES,
  SIGNAL_VISIBLE_EVIDENCE_TEMPLATES,
  UNCLEAR_VISIBLE_EVIDENCE_FALLBACK,
} from "./observation-narrative-registry.ts";
import type {
  ObservationIdentityDecision,
} from "./observation-identity-policy.ts";
import type {
  ObservationRecaptureDecision,
} from "./observation-recapture-policy.ts";
import type {
  AssembledObservationSignals,
} from "./observation-signal-assembler.ts";
import type {
  ObservationStatusDecision,
} from "./observation-status-policy.ts";

export type ObservationNarrativeComposition = {
  imageId: string;
  identityReason: string;
  narrative: AIObservationNarrative;
};

const NARRATIVE_COMPOSER_RELATION_ERROR =
  "Observation narrative composer input relationships are invalid.";
const NARRATIVE_COMPOSER_CONFIGURATION_ERROR =
  "Observation narrative composer configuration is invalid.";

function indexExactImageRelationship<T extends { imageId: string }>(
  imageIds: readonly string[],
  entries: readonly T[],
): ReadonlyMap<string, T> {
  if (entries.length !== imageIds.length) {
    throw new Error(NARRATIVE_COMPOSER_RELATION_ERROR);
  }
  const expected = new Set(imageIds);
  const indexed = new Map<string, T>();
  for (const entry of entries) {
    if (!expected.has(entry.imageId) || indexed.has(entry.imageId)) {
      throw new Error(NARRATIVE_COMPOSER_RELATION_ERROR);
    }
    indexed.set(entry.imageId, entry);
  }
  if (indexed.size !== expected.size) {
    throw new Error(NARRATIVE_COMPOSER_RELATION_ERROR);
  }
  return indexed;
}

function assertTemplateConfiguration(): void {
  const registryCodes = MODEL_SIGNAL_DEFINITIONS.map(({ code }) => code);
  const templateCodes = Object.keys(SIGNAL_VISIBLE_EVIDENCE_TEMPLATES);
  if (
    registryCodes.length !== templateCodes.length
    || registryCodes.some((code) => !Object.hasOwn(
      SIGNAL_VISIBLE_EVIDENCE_TEMPLATES,
      code,
    ))
    || !OBSERVATION_STATUS_VALUES.every((status) =>
      Object.hasOwn(OBSERVATION_TITLE_TEMPLATES, status)
      && Object.hasOwn(OBSERVATION_REASON_TEMPLATES, status)
    )
    || !IDENTITY_CHECK_STATUS_VALUES.every((status) =>
      Object.hasOwn(IDENTITY_REASON_TEMPLATES, status)
    )
    || !EVIDENCE_KEYS.every((key) =>
      Object.hasOwn(RECAPTURE_ACTION_TEMPLATES, key)
    )
  ) {
    throw new Error(NARRATIVE_COMPOSER_CONFIGURATION_ERROR);
  }
}

function uniqueSentences(sentences: readonly string[]): string[] {
  const seen = new Set<string>();
  return sentences.filter((sentence) => {
    if (seen.has(sentence)) return false;
    seen.add(sentence);
    return true;
  });
}

function composeVisibleEvidence(
  observation: AIModelImageObservation,
  assembled: AssembledObservationSignals,
  identity: ObservationIdentityDecision,
  recapture: ObservationRecaptureDecision,
  status: ObservationStatusDecision["status"],
): string {
  const signalByCode = new Map(
    assembled.signals.map((signal) => [signal.signalCode, signal] as const),
  );
  for (const signal of assembled.signals) {
    if (!Object.hasOwn(SIGNAL_VISIBLE_EVIDENCE_TEMPLATES, signal.signalCode)) {
      throw new Error(NARRATIVE_COMPOSER_CONFIGURATION_ERROR);
    }
  }

  const concernEvidence: string[] = [];
  if (identity.status === "mismatch") {
    concernEvidence.push(IDENTITY_MISMATCH_VISIBLE_EVIDENCE);
  }
  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    const signal = signalByCode.get(definition.code);
    if (signal?.severity === "clear") {
      concernEvidence.push(SIGNAL_VISIBLE_EVIDENCE_TEMPLATES[definition.code]);
    }
  }
  if (
    isTextApplicableEvidenceKey(observation.evidenceKey)
    && observation.textIntegrity === "garbled"
  ) {
    concernEvidence.push(GARBLED_TEXT_VISIBLE_EVIDENCE);
  }

  if (status === "concern" && concernEvidence.length === 0) {
    throw new Error(NARRATIVE_COMPOSER_CONFIGURATION_ERROR);
  }

  const modelEvidence: string[] = [];
  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    if (definition.origin !== "model_candidate") continue;
    if (signalByCode.has(definition.code)) {
      modelEvidence.push(SIGNAL_VISIBLE_EVIDENCE_TEMPLATES[definition.code]);
    }
  }

  const needsQualityEvidence = recapture.recaptureNeeded
    || !observation.quality.readable;
  const unclearIdentityEvidence = isIdentityCoreEvidenceKey(
    observation.evidenceKey,
  ) && identity.status === "unclear"
    ? [IDENTITY_UNCLEAR_VISIBLE_EVIDENCE]
    : [];

  let selected: string[];
  if (status === "concern" && needsQualityEvidence) {
    selected = [
      ...uniqueSentences(concernEvidence).slice(0, 2),
      QUALITY_LIMIT_VISIBLE_EVIDENCE,
    ];
  } else {
    selected = uniqueSentences([
      ...concernEvidence,
      ...modelEvidence,
      ...(needsQualityEvidence ? [QUALITY_LIMIT_VISIBLE_EVIDENCE] : []),
      ...unclearIdentityEvidence,
    ]).slice(0, 3);
  }

  selected = uniqueSentences(selected).slice(0, 3);
  if (selected.length > 0) return selected.join(" ");
  if (status === "match") return MATCH_VISIBLE_EVIDENCE_FALLBACK;
  if (status === "unclear") return UNCLEAR_VISIBLE_EVIDENCE_FALLBACK;
  throw new Error(NARRATIVE_COMPOSER_CONFIGURATION_ERROR);
}

function composeUserAction(
  observation: AIModelImageObservation,
  assembled: AssembledObservationSignals,
  recapture: ObservationRecaptureDecision,
  status: ObservationStatusDecision["status"],
): string | null {
  if (recapture.recaptureNeeded) {
    const template = RECAPTURE_ACTION_TEMPLATES[observation.evidenceKey];
    if (!template) throw new Error(NARRATIVE_COMPOSER_CONFIGURATION_ERROR);
    return template;
  }
  if (status === "concern") return CONCERN_REVIEW_ACTION;
  if (status === "unclear") {
    return isIdentityCoreEvidenceKey(observation.evidenceKey)
      ? CORE_IDENTITY_UNCLEAR_ACTION
      : NON_CORE_UNCLEAR_ACTION;
  }
  const hasModelCandidateSignal = assembled.signals.some((signal) =>
    MODEL_SIGNAL_DEFINITIONS.some((definition) =>
      definition.origin === "model_candidate"
      && definition.code === signal.signalCode
    )
  );
  if (status === "match" && hasModelCandidateSignal) {
    return MATCH_CANDIDATE_REVIEW_ACTION;
  }
  return null;
}

export function composeObservationNarratives(
  payload: AIModelObservationPayload,
  assembledSignals: readonly AssembledObservationSignals[],
  identityDecisions: readonly ObservationIdentityDecision[],
  recaptureDecisions: readonly ObservationRecaptureDecision[],
  statusDecisions: readonly ObservationStatusDecision[],
): ObservationNarrativeComposition[] {
  assertTemplateConfiguration();
  const imageIds = payload.observations.map(({ imageId }) => imageId);
  const assembledByImageId = indexExactImageRelationship(imageIds, assembledSignals);
  const identityByImageId = indexExactImageRelationship(imageIds, identityDecisions);
  const recaptureByImageId = indexExactImageRelationship(imageIds, recaptureDecisions);
  const statusByImageId = indexExactImageRelationship(imageIds, statusDecisions);

  return payload.observations.map((observation) => {
    const assembled = assembledByImageId.get(observation.imageId);
    const identity = identityByImageId.get(observation.imageId);
    const recapture = recaptureByImageId.get(observation.imageId);
    const status = statusByImageId.get(observation.imageId);
    if (!assembled || !identity || !recapture || !status) {
      throw new Error(NARRATIVE_COMPOSER_RELATION_ERROR);
    }

    return {
      imageId: observation.imageId,
      identityReason: IDENTITY_REASON_TEMPLATES[identity.status],
      narrative: {
        title: OBSERVATION_TITLE_TEMPLATES[status.status],
        visibleEvidence: composeVisibleEvidence(
          observation,
          assembled,
          identity,
          recapture,
          status.status,
        ),
        reason: OBSERVATION_REASON_TEMPLATES[status.status],
        userAction: composeUserAction(
          observation,
          assembled,
          recapture,
          status.status,
        ),
      },
    };
  });
}

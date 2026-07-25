import type {
  AIObservationSignal,
} from "../contracts/ai-observation-response.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
  type ModelCandidateSignalCode,
  type ModelCandidateSignalSeverity,
} from "./ai-model-observation-registry.ts";
import type {
  AIModelObservationPayload,
  AIModelObservationSignal,
} from "./ai-model-observation-payload.ts";
import type {
  ServerDerivedObservationSignal,
  ServerDerivedSignalsForImage,
} from "./server-derived-observation-signals.ts";

export type AssembledObservationSignals = {
  imageId: string;
  signals: AIObservationSignal[];
};

const SIGNAL_ASSEMBLER_RELATION_ERROR =
  "Observation signal assembler input relationships are invalid.";
const SIGNAL_ASSEMBLER_CONFIGURATION_ERROR =
  "Observation signal assembler configuration is invalid.";

function assertRegistryConfiguration(): void {
  const seenCodes = new Set<string>();
  for (const definition of MODEL_SIGNAL_DEFINITIONS) {
    if (seenCodes.has(definition.code)) {
      throw new Error(SIGNAL_ASSEMBLER_CONFIGURATION_ERROR);
    }
    seenCodes.add(definition.code);
  }
}

function indexDerivedSignals(
  imageIds: readonly string[],
  entries: readonly ServerDerivedSignalsForImage[],
): ReadonlyMap<string, readonly ServerDerivedObservationSignal[]> {
  if (entries.length !== imageIds.length) {
    throw new Error(SIGNAL_ASSEMBLER_RELATION_ERROR);
  }

  const expected = new Set(imageIds);
  const indexed = new Map<string, readonly ServerDerivedObservationSignal[]>();
  for (const entry of entries) {
    if (!expected.has(entry.imageId) || indexed.has(entry.imageId)) {
      throw new Error(SIGNAL_ASSEMBLER_RELATION_ERROR);
    }
    indexed.set(entry.imageId, entry.signals);
  }
  if (indexed.size !== expected.size) {
    throw new Error(SIGNAL_ASSEMBLER_RELATION_ERROR);
  }
  return indexed;
}

function copyRegion<T extends { region: AIObservationSignal["region"] }>(
  signal: T,
): AIObservationSignal["region"] {
  return signal.region ? { ...signal.region } : null;
}

function mergeModelCandidates(
  candidates: readonly AIModelObservationSignal[],
): AIObservationSignal {
  const first = candidates[0];
  if (!first) throw new Error(SIGNAL_ASSEMBLER_CONFIGURATION_ERROR);

  const referenceIds: string[] = [];
  const seenReferenceIds = new Set<string>();
  let severity: ModelCandidateSignalSeverity = "info";
  for (const candidate of candidates) {
    if (candidate.severity === "weak") severity = "weak";
    for (const referenceId of candidate.referenceIds) {
      if (seenReferenceIds.has(referenceId)) continue;
      seenReferenceIds.add(referenceId);
      referenceIds.push(referenceId);
    }
  }

  return {
    signalCode: first.signalCode,
    severity,
    region: copyRegion(first),
    observedValue: first.observedValue,
    expectedValue: null,
    referenceIds,
    modelScore: null,
  };
}

function copyServerDerived(
  signal: ServerDerivedObservationSignal,
): AIObservationSignal {
  return {
    signalCode: signal.signalCode,
    severity: signal.severity,
    region: copyRegion(signal),
    observedValue: signal.observedValue,
    expectedValue: signal.expectedValue,
    referenceIds: [...signal.referenceIds],
    modelScore: null,
  };
}

export function assembleObservationSignals(
  payload: AIModelObservationPayload,
  derivedSignals: readonly ServerDerivedSignalsForImage[],
): AssembledObservationSignals[] {
  assertRegistryConfiguration();

  const imageIds = payload.observations.map(({ imageId }) => imageId);
  const derivedByImageId = indexDerivedSignals(imageIds, derivedSignals);
  const definitionByCode = new Map(
    MODEL_SIGNAL_DEFINITIONS.map((definition) =>
      [definition.code, definition] as const
    ),
  );

  return payload.observations.map((observation) => {
    const modelCandidatesByCode = new Map<
      ModelCandidateSignalCode,
      AIModelObservationSignal[]
    >();
    for (const signal of observation.signals) {
      const definition = definitionByCode.get(signal.signalCode);
      if (!definition || definition.origin !== "model_candidate") {
        throw new Error(SIGNAL_ASSEMBLER_CONFIGURATION_ERROR);
      }
      const candidates = modelCandidatesByCode.get(signal.signalCode) ?? [];
      candidates.push(signal);
      modelCandidatesByCode.set(signal.signalCode, candidates);
    }

    const serverDerivedByCode = new Map<string, ServerDerivedObservationSignal>();
    const serverDerived = derivedByImageId.get(observation.imageId);
    if (!serverDerived) throw new Error(SIGNAL_ASSEMBLER_RELATION_ERROR);
    for (const signal of serverDerived) {
      const definition = definitionByCode.get(signal.signalCode);
      if (!definition || definition.origin !== "server_derived") {
        throw new Error(SIGNAL_ASSEMBLER_CONFIGURATION_ERROR);
      }
      if (serverDerivedByCode.has(signal.signalCode)) {
        throw new Error(SIGNAL_ASSEMBLER_CONFIGURATION_ERROR);
      }
      serverDerivedByCode.set(signal.signalCode, signal);
    }

    const signals: AIObservationSignal[] = [];
    for (const definition of MODEL_SIGNAL_DEFINITIONS) {
      if (definition.origin === "model_candidate") {
        const candidates = modelCandidatesByCode.get(definition.code);
        if (candidates) signals.push(mergeModelCandidates(candidates));
      } else {
        const signal = serverDerivedByCode.get(definition.code);
        if (signal) signals.push(copyServerDerived(signal));
      }
    }

    return { imageId: observation.imageId, signals };
  });
}

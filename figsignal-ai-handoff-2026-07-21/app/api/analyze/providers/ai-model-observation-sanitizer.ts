import type {
  AIModelImageObservation,
  AIModelObservationPayload,
  AIModelObservationSignal,
  AIModelReferenceMatch,
  AIModelTextReading,
} from "./ai-model-observation-payload.ts";
import {
  MODEL_SIGNAL_DEFINITIONS,
  MODEL_TEXT_READING_DEFINITIONS,
  type ModelCandidateSignalCode,
  type ModelCandidateSignalSeverity,
  type ModelSignalDefinition,
  type ModelTextReadingDefinition,
  type ModelTextReadingKind,
  type TextReadingCharacterPolicy,
} from "./ai-model-observation-registry.ts";
import {
  normalizeAIModelTextReadingValue,
} from "./ai-model-observation-normalization.ts";
import type {
  AIStructuralModelImageObservation,
  AIStructuralModelObservationPayload,
  AIStructuralModelObservationSignal,
  AIStructuralModelReferenceMatch,
  AIStructuralModelTextReading,
} from "./ai-model-observation-structural-payload.ts";
import {
  sanitizeValidationDiagnostics,
  type SafeValidationDiagnostic,
} from "./ai-provider.ts";

export type RawPayloadSanitizationResult<T> = {
  success: true;
  data: T;
  recoverableIssues: SafeValidationDiagnostic[];
};

type UnsafeIssue = { path: string; code: string };

const UNSAFE_SINGLE_LINE_CHARACTER_PATTERN = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const PRODUCT_NUMBER_PATTERN = /^(?=.*[\p{L}0-9])[\p{L}0-9 #\-]+$/u;
const MANUFACTURER_NAME_PATTERN = /^(?=.*[\p{L}\p{N}])[\p{L}\p{N} .&'\-]+$/u;
const JAN_PATTERN = /^(?=.*[0-9])[0-9 -]+$/u;

const signalDefinitionByCode = new Map<string, ModelSignalDefinition>(
  MODEL_SIGNAL_DEFINITIONS.map((definition) => [definition.code, definition] as const),
);
const textReadingDefinitionByKind = new Map<string, ModelTextReadingDefinition>(
  MODEL_TEXT_READING_DEFINITIONS.map((definition) => [definition.kind, definition] as const),
);

function hasUnsafeSingleLineCharacters(value: string): boolean {
  return UNSAFE_SINGLE_LINE_CHARACTER_PATTERN.test(value);
}

function isSafeSignalValue(value: string, maxLength: number): boolean {
  return value.length > 0
    && Array.from(value).length <= maxLength
    && !hasUnsafeSingleLineCharacters(value);
}

function satisfiesCharacterPolicy(
  value: string,
  policy: TextReadingCharacterPolicy,
): boolean {
  if (value.length === 0 || hasUnsafeSingleLineCharacters(value)) return false;
  switch (policy) {
    case "jan_digits_with_separators":
      return JAN_PATTERN.test(value);
    case "product_number":
      return PRODUCT_NUMBER_PATTERN.test(value);
    case "manufacturer_name":
      return MANUFACTURER_NAME_PATTERN.test(value);
    case "unicode_single_line":
      return true;
  }
}

function sanitizeIdentityNumber(
  value: string | null,
  path: string,
  issues: UnsafeIssue[],
): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  if (
    Array.from(normalized).length < 1
    || Array.from(normalized).length > 40
    || !PRODUCT_NUMBER_PATTERN.test(normalized)
    || hasUnsafeSingleLineCharacters(normalized)
  ) {
    issues.push({ path, code: "unsafe_identity_number_removed" });
    return null;
  }
  return normalized;
}

function sanitizeIdentityName(
  value: string | null,
  path: string,
  issues: UnsafeIssue[],
): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  if (
    Array.from(normalized).length < 1
    || Array.from(normalized).length > 120
    || hasUnsafeSingleLineCharacters(normalized)
  ) {
    issues.push({ path, code: "unsafe_identity_name_removed" });
    return null;
  }
  return normalized;
}

function sanitizeSignal(
  signal: AIStructuralModelObservationSignal,
  evidenceKey: AIStructuralModelImageObservation["evidenceKey"],
  path: string,
  issues: UnsafeIssue[],
): AIModelObservationSignal | null {
  const definition = signalDefinitionByCode.get(signal.signalCode);
  if (!definition) {
    issues.push({ path: `${path}.signalCode`, code: "unknown_signal_code_removed" });
    return null;
  }
  if (definition.origin === "server_derived") {
    issues.push({
      path: `${path}.signalCode`,
      code: "server_derived_signal_from_model_removed",
    });
    return null;
  }
  if (!new Set<string>(definition.allowedEvidenceKeys).has(evidenceKey)) {
    issues.push({ path: `${path}.signalCode`, code: "signal_role_mismatch_removed" });
    return null;
  }
  const allowedSeverities = new Set<string>(definition.allowedSeverities);
  if (!allowedSeverities.has(signal.severity)) {
    issues.push({
      path: `${path}.severity`,
      code: "signal_severity_not_allowed_removed",
    });
    return null;
  }

  const observedValue = signal.observedValue?.trim() ?? null;
  if (
    definition.grounding.observedValueRequired
    && (
      observedValue === null
      || !isSafeSignalValue(
        observedValue,
        definition.grounding.observedValueMaxLength,
      )
    )
  ) {
    issues.push({ path: `${path}.observedValue`, code: "unsafe_signal_removed" });
    return null;
  }
  if (
    observedValue !== null
    && !isSafeSignalValue(
      observedValue,
      definition.grounding.observedValueMaxLength,
    )
  ) {
    issues.push({ path: `${path}.observedValue`, code: "unsafe_signal_removed" });
    return null;
  }

  if (signal.expectedValue !== null) {
    issues.push({
      path: `${path}.expectedValue`,
      code: "unexpected_expected_value_removed",
    });
  }

  return {
    signalCode: definition.code as ModelCandidateSignalCode,
    severity: signal.severity as ModelCandidateSignalSeverity,
    region: signal.region ? { ...signal.region } : null,
    observedValue,
    expectedValue: null,
    referenceIds: [...signal.referenceIds],
  };
}

function sanitizeTextReading(
  reading: AIStructuralModelTextReading,
  evidenceKey: AIStructuralModelImageObservation["evidenceKey"],
  path: string,
  issues: UnsafeIssue[],
): { reading: AIModelTextReading; duplicateKey: string } | null {
  const definition = textReadingDefinitionByKind.get(reading.kind);
  if (!definition) {
    issues.push({ path: `${path}.kind`, code: "unknown_text_reading_kind_removed" });
    return null;
  }
  if (!new Set<string>(definition.allowedEvidenceKeys).has(evidenceKey)) {
    issues.push({ path: `${path}.kind`, code: "text_reading_role_mismatch" });
    return null;
  }
  if (!new Set<string>(definition.allowedCompleteness).has(reading.completeness)) {
    issues.push({ path: `${path}.completeness`, code: "unsafe_text_reading_removed" });
    return null;
  }

  const value = reading.value.trim();
  if (
    Array.from(value).length > definition.maxLength
    || !satisfiesCharacterPolicy(value, definition.characterPolicy)
  ) {
    issues.push({ path: `${path}.value`, code: "unsafe_text_reading_removed" });
    return null;
  }
  const normalizedValue = normalizeAIModelTextReadingValue(
    value,
    definition.normalization,
  );
  return {
    reading: {
      kind: definition.kind as ModelTextReadingKind,
      value,
      completeness: reading.completeness,
      region: reading.region ? { ...reading.region } : null,
    },
    duplicateKey: `${definition.kind}\u0000${normalizedValue}`,
  };
}

function sanitizeObservation(
  observation: AIStructuralModelImageObservation,
  observationIndex: number,
  issues: UnsafeIssue[],
): AIModelImageObservation {
  const path = `$.observations[${observationIndex}]`;
  const textReadings: AIModelTextReading[] = [];
  const seenReadings = new Set<string>();
  observation.textReadings.forEach((reading, readingIndex) => {
    const readingPath = `${path}.textReadings[${readingIndex}]`;
    const sanitized = sanitizeTextReading(
      reading,
      observation.evidenceKey,
      readingPath,
      issues,
    );
    if (!sanitized) return;
    if (seenReadings.has(sanitized.duplicateKey)) {
      issues.push({
        path: readingPath,
        code: "duplicate_text_reading_removed",
      });
      return;
    }
    seenReadings.add(sanitized.duplicateKey);
    textReadings.push(sanitized.reading);
  });

  const signals = observation.signals.flatMap((signal, signalIndex) => {
    const sanitized = sanitizeSignal(
      signal,
      observation.evidenceKey,
      `${path}.signals[${signalIndex}]`,
      issues,
    );
    return sanitized ? [sanitized] : [];
  });

  return {
    imageId: observation.imageId,
    evidenceKey: observation.evidenceKey,
    quality: {
      readable: observation.quality.readable,
      issues: [...observation.quality.issues],
    },
    identity: {
      observedProductNumber: sanitizeIdentityNumber(
        observation.identity.observedProductNumber,
        `${path}.identity.observedProductNumber`,
        issues,
      ),
      observedProductName: sanitizeIdentityName(
        observation.identity.observedProductName,
        `${path}.identity.observedProductName`,
        issues,
      ),
    },
    textIntegrity: observation.textIntegrity,
    textReadings,
    signals,
  };
}

function hasDirectMatchConnection(
  match: AIStructuralModelReferenceMatch,
  signalCode: string,
  observationsByImageId: ReadonlyMap<string, AIModelImageObservation>,
): boolean {
  return match.imageIds.some((imageId) =>
    observationsByImageId.get(imageId)?.signals.some((signal) =>
      signal.signalCode === signalCode
      && signal.referenceIds.includes(match.caseId)
    ) ?? false
  );
}

function sanitizeReferenceMatch(
  match: AIStructuralModelReferenceMatch,
  matchIndex: number,
  observationsByImageId: ReadonlyMap<string, AIModelImageObservation>,
  issues: UnsafeIssue[],
): AIModelReferenceMatch | null {
  const path = `$.referenceMatches[${matchIndex}]`;
  const allCodesAreDirectlyConnected = match.signalCodes.every((signalCode) => {
    const definition = signalDefinitionByCode.get(signalCode);
    return definition?.origin === "model_candidate"
      && hasDirectMatchConnection(match, signalCode, observationsByImageId);
  });
  if (!allCodesAreDirectlyConnected) {
    issues.push({ path, code: "reference_match_removed" });
    return null;
  }
  return {
    caseId: match.caseId,
    similarity: match.similarity,
    imageIds: [...match.imageIds],
    signalCodes: [...match.signalCodes] as ModelCandidateSignalCode[],
  };
}

export function sanitizeAIModelObservationPayload(
  payload: AIStructuralModelObservationPayload,
): RawPayloadSanitizationResult<AIModelObservationPayload> {
  const issues: UnsafeIssue[] = [];
  const observations = payload.observations.map((observation, observationIndex) =>
    sanitizeObservation(observation, observationIndex, issues)
  );
  const observationsByImageId = new Map(
    observations.map((observation) => [observation.imageId, observation] as const),
  );
  const referenceMatches = payload.referenceMatches.flatMap((match, matchIndex) => {
    const sanitized = sanitizeReferenceMatch(
      match,
      matchIndex,
      observationsByImageId,
      issues,
    );
    return sanitized ? [sanitized] : [];
  });

  return {
    success: true,
    data: { observations, referenceMatches },
    recoverableIssues: sanitizeValidationDiagnostics(issues),
  };
}

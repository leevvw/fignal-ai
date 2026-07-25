import {
  IMAGE_QUALITY_ISSUE_VALUES,
  SIGNAL_SEVERITY_VALUES,
  TEXT_INTEGRITY_VALUES,
  isEvidenceKey,
  type EvidenceKey,
  type ImageQualityIssue,
  type SignalSeverity,
  type TextIntegrity,
} from "../contracts/common.ts";
import type { AIAnalysisRequestDto } from "../contracts/ai-analysis-request.ts";
import {
  REFERENCE_SIMILARITY_VALUES,
  type NormalizedImageRegion,
  type ReferenceSimilarity,
} from "../contracts/ai-observation-response.ts";
import {
  MODEL_TEXT_READING_COMPLETENESS_VALUES,
  type ModelTextReadingCompleteness,
} from "./ai-model-observation-registry.ts";
import {
  AI_MODEL_IDENTITY_KEYS,
  AI_MODEL_IMAGE_OBSERVATION_KEYS,
  AI_MODEL_IMAGE_QUALITY_KEYS,
  AI_MODEL_OBSERVATION_PAYLOAD_KEYS,
  AI_MODEL_REFERENCE_MATCH_KEYS,
  AI_MODEL_SIGNAL_KEYS,
  AI_MODEL_TEXT_READING_KEYS,
} from "./ai-model-observation-payload.ts";
import type {
  AIStructuralModelIdentityObservation,
  AIStructuralModelImageObservation,
  AIStructuralModelImageQuality,
  AIStructuralModelObservationPayload,
  AIStructuralModelObservationSignal,
  AIStructuralModelReferenceMatch,
  AIStructuralModelTextReading,
} from "./ai-model-observation-structural-payload.ts";
import {
  sanitizeValidationDiagnostics,
  type SafeValidationDiagnostic,
} from "./ai-provider.ts";

export type FatalRawPayloadValidationResult<T> =
  | { success: true; data: T }
  | { success: false; fatalIssues: SafeValidationDiagnostic[] };

type RecordValue = Record<string, unknown>;
type UnsafeIssue = { path: string; code: string };

class StructuralValidator {
  readonly issues: UnsafeIssue[] = [];

  issue(path: string, code: string) {
    this.issues.push({ path, code });
  }

  record(value: unknown, path: string, keys: readonly string[]): RecordValue | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      this.issue(path, "invalid_type");
      return null;
    }
    const record = value as RecordValue;
    const allowed = new Set(keys);
    for (const key of Object.keys(record)) {
      if (!allowed.has(key)) this.issue(`${path}.${key}`, "unknown_field");
    }
    for (const key of keys) {
      if (!Object.hasOwn(record, key)) this.issue(`${path}.${key}`, "required");
    }
    return record;
  }

  array(value: unknown, path: string): unknown[] | null {
    if (!Array.isArray(value)) {
      this.issue(path, "invalid_type");
      return null;
    }
    return value;
  }

  string(value: unknown, path: string): string | null {
    if (typeof value !== "string") {
      this.issue(path, "invalid_type");
      return null;
    }
    return value.trim();
  }

  nonEmptyString(value: unknown, path: string): string | null {
    const normalized = this.string(value, path);
    if (normalized === null) return null;
    if (normalized.length === 0) {
      this.issue(path, "non_empty_string");
      return null;
    }
    return normalized;
  }

  nullableString(value: unknown, path: string): string | null | undefined {
    if (value === null) return null;
    const normalized = this.string(value, path);
    return normalized === null ? undefined : normalized;
  }

  enumValue<T extends string>(
    value: unknown,
    values: readonly T[],
    path: string,
  ): T | null {
    if (typeof value !== "string" || !values.includes(value as T)) {
      this.issue(path, "invalid_enum");
      return null;
    }
    return value as T;
  }

  stringArray(
    value: unknown,
    path: string,
    options: { minItems?: number; unique?: boolean } = {},
  ): string[] | null {
    const values = this.array(value, path);
    if (!values) return null;
    if (options.minItems !== undefined && values.length < options.minItems) {
      this.issue(path, "min_items");
    }
    const parsed = values.map((item, index) =>
      this.nonEmptyString(item, `${path}[${index}]`)
    );
    if (options.unique) {
      this.unique(
        parsed.flatMap((item, index) => item === null ? [] : [{ value: item, index }]),
        (index) => `${path}[${index}]`,
      );
    }
    return parsed.some((item) => item === null) ? null : parsed as string[];
  }

  unique(
    items: readonly { value: string; index: number }[],
    pathForIndex: (index: number) => string,
  ) {
    const seen = new Set<string>();
    for (const { value, index } of items) {
      if (seen.has(value)) this.issue(pathForIndex(index), "duplicate");
      else seen.add(value);
    }
  }
}

function parseRegion(
  value: unknown,
  path: string,
  validator: StructuralValidator,
): NormalizedImageRegion | null | undefined {
  if (value === null) return null;
  const record = validator.record(value, path, ["x", "y", "width", "height"]);
  if (!record) return undefined;

  const coordinates = ["x", "y", "width", "height"] as const;
  const parsed: Partial<Record<(typeof coordinates)[number], number>> = {};
  for (const coordinate of coordinates) {
    const candidate = record[coordinate];
    if (typeof candidate !== "number" || !Number.isFinite(candidate)) {
      validator.issue(`${path}.${coordinate}`, "finite_number");
    } else {
      parsed[coordinate] = candidate;
    }
  }
  if (coordinates.some((coordinate) => parsed[coordinate] === undefined)) return undefined;

  const { x, y, width, height } = parsed as NormalizedImageRegion;
  if (x < 0 || x > 1) validator.issue(`${path}.x`, "out_of_range");
  if (y < 0 || y > 1) validator.issue(`${path}.y`, "out_of_range");
  if (width <= 0 || width > 1) validator.issue(`${path}.width`, "out_of_range");
  if (height <= 0 || height > 1) validator.issue(`${path}.height`, "out_of_range");
  if (x + width > 1) validator.issue(`${path}.width`, "region_out_of_bounds");
  if (y + height > 1) validator.issue(`${path}.height`, "region_out_of_bounds");
  return { x, y, width, height };
}

function parseQuality(
  value: unknown,
  path: string,
  validator: StructuralValidator,
): AIStructuralModelImageQuality | null {
  const record = validator.record(value, path, AI_MODEL_IMAGE_QUALITY_KEYS);
  if (!record) return null;
  let readable: boolean | null = null;
  if (typeof record.readable === "boolean") readable = record.readable;
  else validator.issue(`${path}.readable`, "invalid_type");

  const issueValues = validator.array(record.issues, `${path}.issues`);
  let issues: ImageQualityIssue[] | null = null;
  if (issueValues) {
    if (issueValues.length === 0) validator.issue(`${path}.issues`, "min_items");
    const parsed = issueValues.map((item, index) =>
      validator.enumValue(
        item,
        IMAGE_QUALITY_ISSUE_VALUES,
        `${path}.issues[${index}]`,
      )
    );
    validator.unique(
      parsed.flatMap((item, index) => item === null ? [] : [{ value: item, index }]),
      (index) => `${path}.issues[${index}]`,
    );
    const validIssues = parsed.filter((item): item is ImageQualityIssue => item !== null);
    if (validIssues.includes("none") && validIssues.length > 1) {
      validator.issue(`${path}.issues`, "none_must_be_exclusive");
    }
    if (!parsed.some((item) => item === null)) issues = validIssues;
  }
  return readable !== null && issues ? { readable, issues } : null;
}

function parseIdentity(
  value: unknown,
  path: string,
  validator: StructuralValidator,
): AIStructuralModelIdentityObservation | null {
  const record = validator.record(value, path, AI_MODEL_IDENTITY_KEYS);
  if (!record) return null;
  const observedProductNumber = validator.nullableString(
    record.observedProductNumber,
    `${path}.observedProductNumber`,
  );
  const observedProductName = validator.nullableString(
    record.observedProductName,
    `${path}.observedProductName`,
  );
  return observedProductNumber !== undefined && observedProductName !== undefined
    ? { observedProductNumber, observedProductName }
    : null;
}

function parseTextReading(
  value: unknown,
  path: string,
  validator: StructuralValidator,
): AIStructuralModelTextReading | null {
  const record = validator.record(value, path, AI_MODEL_TEXT_READING_KEYS);
  if (!record) return null;
  const kind = validator.nonEmptyString(record.kind, `${path}.kind`);
  const readingValue = validator.string(record.value, `${path}.value`);
  const completeness = validator.enumValue<ModelTextReadingCompleteness>(
    record.completeness,
    MODEL_TEXT_READING_COMPLETENESS_VALUES,
    `${path}.completeness`,
  );
  const region = parseRegion(record.region, `${path}.region`, validator);
  return kind && readingValue !== null && completeness && region !== undefined
    ? { kind, value: readingValue, completeness, region }
    : null;
}

function parseSignal(
  value: unknown,
  path: string,
  validator: StructuralValidator,
  allowedReferenceIds: ReadonlySet<string>,
): AIStructuralModelObservationSignal | null {
  const record = validator.record(value, path, AI_MODEL_SIGNAL_KEYS);
  if (!record) return null;
  const signalCode = validator.nonEmptyString(record.signalCode, `${path}.signalCode`);
  const severity = validator.enumValue<SignalSeverity>(
    record.severity,
    SIGNAL_SEVERITY_VALUES,
    `${path}.severity`,
  );
  const region = parseRegion(record.region, `${path}.region`, validator);
  const observedValue = validator.nullableString(record.observedValue, `${path}.observedValue`);
  const expectedValue = validator.nullableString(record.expectedValue, `${path}.expectedValue`);
  const referenceIds = validator.stringArray(
    record.referenceIds,
    `${path}.referenceIds`,
    { unique: true },
  );
  referenceIds?.forEach((referenceId, index) => {
    if (!allowedReferenceIds.has(referenceId)) {
      validator.issue(`${path}.referenceIds[${index}]`, "unknown_reference_id");
    }
  });
  return signalCode && severity && region !== undefined
    && observedValue !== undefined && expectedValue !== undefined && referenceIds
    ? { signalCode, severity, region, observedValue, expectedValue, referenceIds }
    : null;
}

function parseObservation(
  value: unknown,
  path: string,
  validator: StructuralValidator,
  requestImages: ReadonlyMap<string, EvidenceKey>,
  allowedReferenceIds: ReadonlySet<string>,
): AIStructuralModelImageObservation | null {
  const record = validator.record(value, path, AI_MODEL_IMAGE_OBSERVATION_KEYS);
  if (!record) return null;
  const imageId = validator.nonEmptyString(record.imageId, `${path}.imageId`);
  let evidenceKey: EvidenceKey | null = null;
  if (isEvidenceKey(record.evidenceKey)) evidenceKey = record.evidenceKey;
  else validator.issue(`${path}.evidenceKey`, "invalid_evidence_key");

  if (imageId) {
    const expectedEvidenceKey = requestImages.get(imageId);
    if (expectedEvidenceKey === undefined) {
      validator.issue(`${path}.imageId`, "unknown_image_id");
    } else if (evidenceKey && expectedEvidenceKey !== evidenceKey) {
      validator.issue(`${path}.evidenceKey`, "evidence_key_mismatch");
    }
  }

  const quality = parseQuality(record.quality, `${path}.quality`, validator);
  const identity = parseIdentity(record.identity, `${path}.identity`, validator);
  const textIntegrity = validator.enumValue<TextIntegrity>(
    record.textIntegrity,
    TEXT_INTEGRITY_VALUES,
    `${path}.textIntegrity`,
  );
  const textReadingValues = validator.array(record.textReadings, `${path}.textReadings`);
  const textReadings = textReadingValues?.map((item, index) =>
    parseTextReading(item, `${path}.textReadings[${index}]`, validator)
  ) ?? null;
  const signalValues = validator.array(record.signals, `${path}.signals`);
  const signals = signalValues?.map((item, index) =>
    parseSignal(item, `${path}.signals[${index}]`, validator, allowedReferenceIds)
  ) ?? null;

  if (!imageId || !evidenceKey || !quality || !identity || !textIntegrity
    || !textReadings || textReadings.some((item) => item === null)
    || !signals || signals.some((item) => item === null)) {
    return null;
  }
  return {
    imageId,
    evidenceKey,
    quality,
    identity,
    textIntegrity,
    textReadings: textReadings as AIStructuralModelTextReading[],
    signals: signals as AIStructuralModelObservationSignal[],
  };
}

function parseReferenceMatch(
  value: unknown,
  path: string,
  validator: StructuralValidator,
  reviewedCaseIds: ReadonlySet<string>,
  requestImageIds: ReadonlySet<string>,
): AIStructuralModelReferenceMatch | null {
  const record = validator.record(value, path, AI_MODEL_REFERENCE_MATCH_KEYS);
  if (!record) return null;
  const caseId = validator.nonEmptyString(record.caseId, `${path}.caseId`);
  if (caseId && !reviewedCaseIds.has(caseId)) {
    validator.issue(`${path}.caseId`, "unknown_case_id");
  }
  const similarity = validator.enumValue<ReferenceSimilarity>(
    record.similarity,
    REFERENCE_SIMILARITY_VALUES,
    `${path}.similarity`,
  );
  const imageIds = validator.stringArray(
    record.imageIds,
    `${path}.imageIds`,
    { minItems: 1, unique: true },
  );
  imageIds?.forEach((imageId, index) => {
    if (!requestImageIds.has(imageId)) {
      validator.issue(`${path}.imageIds[${index}]`, "unknown_image_id");
    }
  });
  const signalCodes = validator.stringArray(
    record.signalCodes,
    `${path}.signalCodes`,
    { minItems: 1, unique: true },
  );
  return caseId && similarity && imageIds && signalCodes
    ? { caseId, similarity, imageIds, signalCodes }
    : null;
}

export function validateAIModelObservationStructuralPayload(
  value: unknown,
  request: AIAnalysisRequestDto,
): FatalRawPayloadValidationResult<AIStructuralModelObservationPayload> {
  const validator = new StructuralValidator();
  const payload = validator.record(value, "$", AI_MODEL_OBSERVATION_PAYLOAD_KEYS);
  if (!payload) {
    return {
      success: false,
      fatalIssues: sanitizeValidationDiagnostics(validator.issues),
    };
  }

  const requestImages = new Map(
    request.images.map((image) => [image.imageId, image.evidenceKey] as const),
  );
  const requestImageIds = new Set(requestImages.keys());
  const officialReferenceIds = request.references.officialProductReferences
    .map((reference) => reference.referenceId);
  const reviewedCaseIds = new Set(
    request.references.reviewedCases.map((reviewedCase) => reviewedCase.caseId),
  );
  const allowedReferenceIds = new Set([
    ...officialReferenceIds,
    ...reviewedCaseIds,
  ]);

  const observationValues = validator.array(payload.observations, "$.observations");
  if (observationValues && observationValues.length !== request.images.length) {
    validator.issue("$.observations", "observation_count_mismatch");
  }
  const observations = observationValues?.map((item, index) =>
    parseObservation(
      item,
      `$.observations[${index}]`,
      validator,
      requestImages,
      allowedReferenceIds,
    )
  ) ?? null;
  if (observations) {
    validator.unique(
      observations.flatMap((item, index) =>
        item === null ? [] : [{ value: item.imageId, index }]
      ),
      (index) => `$.observations[${index}].imageId`,
    );
    const observedIds = new Set(
      observations.flatMap((item) => item === null ? [] : [item.imageId]),
    );
    for (const image of request.images) {
      if (!observedIds.has(image.imageId)) {
        validator.issue("$.observations", "missing_observation");
      }
    }
  }

  const referenceMatchValues = validator.array(
    payload.referenceMatches,
    "$.referenceMatches",
  );
  const referenceMatches = referenceMatchValues?.map((item, index) =>
    parseReferenceMatch(
      item,
      `$.referenceMatches[${index}]`,
      validator,
      reviewedCaseIds,
      requestImageIds,
    )
  ) ?? null;
  if (referenceMatches) {
    validator.unique(
      referenceMatches.flatMap((item, index) =>
        item === null ? [] : [{ value: item.caseId, index }]
      ),
      (index) => `$.referenceMatches[${index}].caseId`,
    );
  }

  if (validator.issues.length > 0 || !observations || !referenceMatches
    || observations.some((item) => item === null)
    || referenceMatches.some((item) => item === null)) {
    return {
      success: false,
      fatalIssues: sanitizeValidationDiagnostics(validator.issues),
    };
  }

  return {
    success: true,
    data: {
      observations: observations as AIStructuralModelImageObservation[],
      referenceMatches: referenceMatches as AIStructuralModelReferenceMatch[],
    },
  };
}

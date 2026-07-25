import {
  IDENTITY_CHECK_STATUS_VALUES,
  IMAGE_QUALITY_ISSUE_VALUES,
  OBSERVATION_STATUS_VALUES,
  SIGNAL_SEVERITY_VALUES,
  TEXT_INTEGRITY_VALUES,
  isEvidenceKey,
  type IdentityCheckStatus,
  type ImageQualityIssue,
  type ObservationStatus,
  type SignalSeverity,
  type TextIntegrity,
} from "./common.ts";
import type { AIAnalysisRequestDto } from "./ai-analysis-request.ts";
import type { ValidationIssue, ValidationResult } from "./ai-analysis-request-validator.ts";
import {
  isTextApplicableEvidenceKey,
} from "./observation-policy-registry.ts";
import {
  REFERENCE_SIMILARITY_VALUES,
  containsForbiddenCertaintyClaim,
  type AIImageObservation,
  type AIImageQuality,
  type AIIdentityCheck,
  type AIModelExecution,
  type AIObservationNarrative,
  type AIObservationResponseDto,
  type AIObservationSignal,
  type AIReferenceMatch,
  type NormalizedImageRegion,
  type ReferenceSimilarity,
} from "./ai-observation-response.ts";

type RecordValue = Record<string, unknown>;
type IndexedValue = { value: string; index: number };

const UNGROUNDED_OFFICIAL_COMPARISON_PATTERNS = [
  /\b(?:consistent with|matches?|complies? with|conforms? to|meets?|aligns? with)\b[^.!?\n]{0,100}\bofficial\b[^.!?\n]{0,100}\b(?:packaging|production|manufacturer|standards?)\b/i,
  /\b(?:supports?|indicates?|suggests?|confirms?)\b[^.!?\n]{0,100}\b(?:official product|authentic(?:ity)?|genuine)\b/i,
] as const;
const UNGROUNDED_BARCODE_CLAIM_PATTERNS = [
  /\b(?:matches?|consistent with|corresponds? to|conforms? to)\b[^.!?\n]{0,80}\b(?:expected\s+(?:barcode|format)|official\s+(?:product\s+)?(?:barcode|jan)|correct\s+(?:product\s+)?barcode)\b/i,
  /\b(?:expected\s+(?:barcode|format)|official\s+(?:product\s+)?(?:barcode|jan)|correct\s+(?:product\s+)?barcode)\b[^.!?\n]{0,80}\b(?:matches?|consistent|correct|valid)\b/i,
] as const;

class ResponseValidator {
  readonly issues: ValidationIssue[] = [];

  issue(path: string, code: string, message: string) {
    this.issues.push({ path, code, message });
  }

  record(value: unknown, path: string, keys: readonly string[]): RecordValue | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      this.issue(path, "invalid_type", "Expected an object.");
      return null;
    }
    const record = value as RecordValue;
    const allowed = new Set(keys);
    for (const key of Object.keys(record)) {
      if (!allowed.has(key)) this.issue(`${path}.${key}`, "unknown_field", "Unknown field.");
    }
    for (const key of keys) {
      if (!Object.hasOwn(record, key)) this.issue(`${path}.${key}`, "required", "Required field is missing.");
    }
    return record;
  }

  array(value: unknown, path: string): unknown[] | null {
    if (!Array.isArray(value)) {
      this.issue(path, "invalid_type", "Expected an array.");
      return null;
    }
    return value;
  }

  nonEmptyString(value: unknown, path: string): string | null {
    if (typeof value !== "string") {
      this.issue(path, "non_empty_string", "Expected a non-empty string.");
      return null;
    }
    const normalized = value.trim();
    if (!normalized) {
      this.issue(path, "non_empty_string", "Expected a non-empty string.");
      return null;
    }
    return normalized;
  }

  nullableString(value: unknown, path: string): string | null | undefined {
    if (value === null) return null;
    return this.nonEmptyString(value, path) ?? undefined;
  }

  enumValue<T extends string>(value: unknown, values: readonly T[], path: string): T | null {
    if (typeof value !== "string" || !values.includes(value as T)) {
      this.issue(path, "invalid_enum", `Expected one of: ${values.join(", ")}.`);
      return null;
    }
    return value as T;
  }

  boolean(value: unknown, path: string): boolean | null {
    if (typeof value !== "boolean") {
      this.issue(path, "invalid_type", "Expected a boolean.");
      return null;
    }
    return value;
  }

  unique(items: readonly IndexedValue[], pathForIndex: (index: number) => string) {
    const firstIndex = new Map<string, number>();
    for (const { value, index } of items) {
      const previous = firstIndex.get(value);
      if (previous === undefined) firstIndex.set(value, index);
      else this.issue(pathForIndex(index), "duplicate", `Duplicate value also used at index ${previous}.`);
    }
  }
}

function isIsoDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = Number(match[7] ?? 0);
  const offsetMinute = Number(match[8] ?? 0);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    && hour <= 23 && minute <= 59 && second <= 59 && offsetHour <= 23 && offsetMinute <= 59
    && !Number.isNaN(Date.parse(value));
}

function parseRegion(value: unknown, path: string, validator: ResponseValidator): NormalizedImageRegion | null | undefined {
  if (value === null) return null;
  const record = validator.record(value, path, ["x", "y", "width", "height"]);
  if (!record) return undefined;
  const coordinates = ["x", "y", "width", "height"].map((key) => {
    const coordinate = record[key];
    if (typeof coordinate !== "number" || !Number.isFinite(coordinate)) {
      validator.issue(`${path}.${key}`, "invalid_coordinate", "Expected a finite normalized number.");
      return null;
    }
    return coordinate;
  });
  if (coordinates.some((coordinate) => coordinate === null)) return undefined;
  const [x, y, width, height] = coordinates as number[];
  if (x < 0 || x > 1) validator.issue(`${path}.x`, "invalid_coordinate", "x must be between 0 and 1.");
  if (y < 0 || y > 1) validator.issue(`${path}.y`, "invalid_coordinate", "y must be between 0 and 1.");
  if (width <= 0 || width > 1) validator.issue(`${path}.width`, "invalid_coordinate", "width must be greater than 0 and at most 1.");
  if (height <= 0 || height > 1) validator.issue(`${path}.height`, "invalid_coordinate", "height must be greater than 0 and at most 1.");
  if (x + width > 1) validator.issue(path, "region_out_of_bounds", "x + width must be at most 1.");
  if (y + height > 1) validator.issue(path, "region_out_of_bounds", "y + height must be at most 1.");
  return { x, y, width, height };
}

function parseStringArray(
  value: unknown,
  path: string,
  validator: ResponseValidator,
  options: { minItems?: number } = {},
): string[] | null {
  const values = validator.array(value, path);
  if (!values) return null;
  if (options.minItems && values.length < options.minItems) validator.issue(path, "min_items", `Expected at least ${options.minItems} item(s).`);
  const parsed = values.map((item, index) => validator.nonEmptyString(item, `${path}[${index}]`));
  validator.unique(
    parsed.flatMap((item, index) => item ? [{ value: item, index }] : []),
    (index) => `${path}[${index}]`,
  );
  return parsed.some((item) => item === null) ? null : parsed as string[];
}

function parseQuality(value: unknown, path: string, validator: ResponseValidator): AIImageQuality | null {
  const record = validator.record(value, path, ["readable", "issues", "recaptureNeeded"]);
  if (!record) return null;
  const readable = validator.boolean(record.readable, `${path}.readable`);
  const recaptureNeeded = validator.boolean(record.recaptureNeeded, `${path}.recaptureNeeded`);
  const values = validator.array(record.issues, `${path}.issues`);
  if (values?.length === 0) validator.issue(`${path}.issues`, "min_items", "At least one quality issue value is required.");
  const issues = values?.map((item, index) => validator.enumValue<ImageQualityIssue>(item, IMAGE_QUALITY_ISSUE_VALUES, `${path}.issues[${index}]`)) ?? null;
  if (issues) {
    validator.unique(
      issues.flatMap((item, index) => item ? [{ value: item, index }] : []),
      (index) => `${path}.issues[${index}]`,
    );
    if (issues.includes("none") && issues.length !== 1) {
      validator.issue(`${path}.issues`, "none_with_other_issue", "none cannot be combined with another quality issue.");
    }
  }
  if (readable === null || recaptureNeeded === null || !issues || issues.length === 0 || issues.some((item) => item === null)) return null;
  return { readable, issues: issues as ImageQualityIssue[], recaptureNeeded };
}

function parseIdentity(value: unknown, path: string, validator: ResponseValidator): AIIdentityCheck | null {
  const record = validator.record(value, path, ["status", "observedProductNumber", "observedProductName", "reason"]);
  if (!record) return null;
  const status = validator.enumValue<IdentityCheckStatus>(record.status, IDENTITY_CHECK_STATUS_VALUES, `${path}.status`);
  const observedProductNumber = validator.nullableString(record.observedProductNumber, `${path}.observedProductNumber`);
  const observedProductName = validator.nullableString(record.observedProductName, `${path}.observedProductName`);
  const reason = validator.nonEmptyString(record.reason, `${path}.reason`);
  if (reason && containsForbiddenCertaintyClaim(reason)) {
    validator.issue(`${path}.reason`, "forbidden_claim", "Identity reason contains a prohibited certainty claim.");
  }
  return status && observedProductNumber !== undefined && observedProductName !== undefined && reason
    ? { status, observedProductNumber, observedProductName, reason }
    : null;
}

function containsPattern(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function observationTexts(
  observation: AIImageObservation,
  path: string,
): Array<{ text: string; path: string }> {
  return [
    { text: observation.identityCheck.reason, path: `${path}.identityCheck.reason` },
    { text: observation.narrative.title, path: `${path}.narrative.title` },
    { text: observation.narrative.visibleEvidence, path: `${path}.narrative.visibleEvidence` },
    { text: observation.narrative.reason, path: `${path}.narrative.reason` },
    ...(observation.narrative.userAction === null
      ? []
      : [{ text: observation.narrative.userAction, path: `${path}.narrative.userAction` }]),
  ];
}

function explicitProductMetadataValues(
  request: AIAnalysisRequestDto,
  evidenceKey: AIImageObservation["evidenceKey"],
): ReadonlySet<string> {
  const product = request.product;
  const identityValues = [
    product.nendoroidNumber,
    product.name,
    ...Object.values(product.localizedNames),
    product.characterName,
    product.seriesName,
    product.manufacturer,
    product.edition,
  ];
  let values: Array<string | null | undefined> = [];

  switch (evidenceKey) {
    case "boxFront":
      values = identityValues;
      break;
    case "boxBack":
      values = [...identityValues, product.janCode];
      break;
    case "barcode":
      values = [product.janCode];
      break;
    case "baseMark":
      values = [product.nendoroidNumber, product.manufacturer];
      break;
    case "accessories":
      values = product.expectedAccessories.map((accessory) => accessory.name);
      break;
    case "facePaint":
    case "figureFull":
    case "purchaseProof":
      values = [];
      break;
  }

  return new Set(values.flatMap((value) => {
    if (value === null || value === undefined) return [];
    const normalized = value.trim();
    return normalized ? [normalized] : [];
  }));
}

function validateObservationGrounding(
  observation: AIImageObservation,
  observationIndex: number,
  request: AIAnalysisRequestDto,
  validator: ResponseValidator,
) {
  const path = `$.observations[${observationIndex}]`;
  const texts = observationTexts(observation, path);

  if (request.references.officialProductReferences.length === 0) {
    for (const item of texts) {
      if (containsPattern(item.text, UNGROUNDED_OFFICIAL_COMPARISON_PATTERNS)) {
        validator.issue(
          item.path,
          "ungrounded_official_comparison",
          "Official comparison requires an official product reference in the request.",
        );
      }
    }
  }

  if (observation.evidenceKey === "barcode" && request.product.janCode === null) {
    for (const item of texts) {
      if (containsPattern(item.text, UNGROUNDED_BARCODE_CLAIM_PATTERNS)) {
        validator.issue(
          item.path,
          "ungrounded_barcode_claim",
          "Barcode comparison requires a request JAN code or an explicit reference.",
        );
      }
    }
  }

  const metadataValues = explicitProductMetadataValues(request, observation.evidenceKey);
  observation.signals.forEach((signal, signalIndex) => {
    if (
      signal.expectedValue !== null
      && signal.referenceIds.length === 0
      && !metadataValues.has(signal.expectedValue)
    ) {
      validator.issue(
        `${path}.signals[${signalIndex}].expectedValue`,
        "ungrounded_expected_value",
        "Expected value must be grounded in a request reference or explicit product metadata.",
      );
    }
  });
}

function parseSignal(
  value: unknown,
  path: string,
  validator: ResponseValidator,
  allowedReferenceIds: ReadonlySet<string>,
): AIObservationSignal | null {
  const record = validator.record(value, path, ["signalCode", "severity", "region", "observedValue", "expectedValue", "referenceIds", "modelScore"]);
  if (!record) return null;
  const signalCode = validator.nonEmptyString(record.signalCode, `${path}.signalCode`);
  const severity = validator.enumValue<SignalSeverity>(record.severity, SIGNAL_SEVERITY_VALUES, `${path}.severity`);
  const region = parseRegion(record.region, `${path}.region`, validator);
  const observedValue = validator.nullableString(record.observedValue, `${path}.observedValue`);
  const expectedValue = validator.nullableString(record.expectedValue, `${path}.expectedValue`);
  const referenceIds = parseStringArray(record.referenceIds, `${path}.referenceIds`, validator);
  referenceIds?.forEach((referenceId, index) => {
    if (!allowedReferenceIds.has(referenceId)) validator.issue(`${path}.referenceIds[${index}]`, "unknown_reference_id", "Reference ID was not included in the request.");
  });
  let modelScore: number | null | undefined;
  if (record.modelScore === null) modelScore = null;
  else if (typeof record.modelScore === "number" && Number.isFinite(record.modelScore) && record.modelScore >= 0 && record.modelScore <= 1) modelScore = record.modelScore;
  else validator.issue(`${path}.modelScore`, "invalid_model_score", "Expected null or a finite number between 0 and 1.");
  return signalCode && severity && region !== undefined && observedValue !== undefined && expectedValue !== undefined
    && referenceIds && modelScore !== undefined
    ? { signalCode, severity, region, observedValue, expectedValue, referenceIds, modelScore }
    : null;
}

function parseNarrative(value: unknown, path: string, validator: ResponseValidator): AIObservationNarrative | null {
  const record = validator.record(value, path, ["title", "visibleEvidence", "reason", "userAction"]);
  if (!record) return null;
  const title = validator.nonEmptyString(record.title, `${path}.title`);
  const visibleEvidence = validator.nonEmptyString(record.visibleEvidence, `${path}.visibleEvidence`);
  const reason = validator.nonEmptyString(record.reason, `${path}.reason`);
  const userAction = validator.nullableString(record.userAction, `${path}.userAction`);
  const texts = [[title, `${path}.title`], [visibleEvidence, `${path}.visibleEvidence`], [reason, `${path}.reason`], [userAction, `${path}.userAction`]] as const;
  for (const [text, textPath] of texts) {
    if (text && containsForbiddenCertaintyClaim(text)) {
      validator.issue(textPath, "forbidden_claim", "Narrative contains a prohibited certainty claim.");
    }
  }
  return title && visibleEvidence && reason && userAction !== undefined ? { title, visibleEvidence, reason, userAction } : null;
}

function parseObservation(
  value: unknown,
  path: string,
  validator: ResponseValidator,
  allowedReferenceIds: ReadonlySet<string>,
): AIImageObservation | null {
  const record = validator.record(value, path, ["imageId", "evidenceKey", "status", "quality", "identityCheck", "textIntegrity", "signals", "narrative"]);
  if (!record) return null;
  const imageId = validator.nonEmptyString(record.imageId, `${path}.imageId`);
  let evidenceKey = null;
  if (isEvidenceKey(record.evidenceKey)) evidenceKey = record.evidenceKey;
  else validator.issue(`${path}.evidenceKey`, "invalid_evidence_key", "Unknown evidence key.");
  const status = validator.enumValue<ObservationStatus>(record.status, OBSERVATION_STATUS_VALUES, `${path}.status`);
  const quality = parseQuality(record.quality, `${path}.quality`, validator);
  const identityCheck = parseIdentity(record.identityCheck, `${path}.identityCheck`, validator);
  const textIntegrity = validator.enumValue<TextIntegrity>(record.textIntegrity, TEXT_INTEGRITY_VALUES, `${path}.textIntegrity`);
  const signalValues = validator.array(record.signals, `${path}.signals`);
  const signals = signalValues?.map((item, index) => parseSignal(item, `${path}.signals[${index}]`, validator, allowedReferenceIds)) ?? null;
  if (signals) {
    validator.unique(
      signals.flatMap((item, index) => item ? [{ value: item.signalCode, index }] : []),
      (index) => `${path}.signals[${index}].signalCode`,
    );
  }
  const narrative = parseNarrative(record.narrative, `${path}.narrative`, validator);

  if (status && quality && status === "match" && !quality.readable) validator.issue(`${path}.quality.readable`, "match_requires_readable", "A match observation must be readable.");
  if (quality?.recaptureNeeded && narrative?.userAction === null) validator.issue(`${path}.narrative.userAction`, "recapture_action_required", "Recapture requires a user action.");
  if (identityCheck?.status === "mismatch" && status && status !== "concern") validator.issue(`${path}.status`, "identity_mismatch_requires_concern", "Identity mismatch requires concern status.");
  if (evidenceKey && textIntegrity) {
    const textApplicable = isTextApplicableEvidenceKey(evidenceKey);
    if (textApplicable && textIntegrity === "not_applicable") validator.issue(`${path}.textIntegrity`, "text_integrity_required", "Text integrity applies to this evidence role.");
    if (!textApplicable && textIntegrity !== "not_applicable") validator.issue(`${path}.textIntegrity`, "text_integrity_not_applicable", "Text integrity does not apply to this evidence role.");
    if (textIntegrity === "garbled" && status && status !== "concern") validator.issue(`${path}.status`, "garbled_requires_concern", "Garbled text requires concern status.");
  }
  if (status && signals) {
    const hasClear = signals.some((signal) => signal?.severity === "clear");
    const hasIdentityMismatch = identityCheck?.status === "mismatch";
    const hasGarbledApplicableText = Boolean(
      evidenceKey
      && textIntegrity === "garbled"
      && isTextApplicableEvidenceKey(evidenceKey),
    );
    if (
      status === "concern"
      && !hasClear
      && !hasIdentityMismatch
      && !hasGarbledApplicableText
    ) {
      validator.issue(
        `${path}.status`,
        "concern_basis_required",
        "Concern status requires a clear signal, identity mismatch, or applicable garbled text.",
      );
    }
    if (status !== "concern" && hasClear) validator.issue(`${path}.status`, "clear_signal_requires_concern", "A clear signal requires concern status.");
  }

  if (!imageId || !evidenceKey || !status || !quality || !identityCheck || !textIntegrity || !signals
    || signals.some((signal) => signal === null) || !narrative) return null;
  return { imageId, evidenceKey, status, quality, identityCheck, textIntegrity, signals: signals as AIObservationSignal[], narrative };
}

function parseReferenceMatch(value: unknown, path: string, validator: ResponseValidator): AIReferenceMatch | null {
  const record = validator.record(value, path, ["caseId", "similarity", "imageIds", "signalCodes", "reason"]);
  if (!record) return null;
  const caseId = validator.nonEmptyString(record.caseId, `${path}.caseId`);
  const similarity = validator.enumValue<ReferenceSimilarity>(record.similarity, REFERENCE_SIMILARITY_VALUES, `${path}.similarity`);
  const imageIds = parseStringArray(record.imageIds, `${path}.imageIds`, validator, { minItems: 1 });
  const signalCodes = parseStringArray(record.signalCodes, `${path}.signalCodes`, validator, { minItems: 1 });
  const reason = validator.nonEmptyString(record.reason, `${path}.reason`);
  return caseId && similarity && imageIds && imageIds.length > 0 && signalCodes && signalCodes.length > 0 && reason
    ? { caseId, similarity, imageIds, signalCodes, reason }
    : null;
}

function parseModelExecution(value: unknown, path: string, validator: ResponseValidator): AIModelExecution | null {
  const record = validator.record(value, path, ["provider", "modelName", "modelVersion", "promptVersion", "knowledgeVersion", "completedAt"]);
  if (!record) return null;
  const provider = validator.nonEmptyString(record.provider, `${path}.provider`);
  const modelName = validator.nonEmptyString(record.modelName, `${path}.modelName`);
  const modelVersion = validator.nullableString(record.modelVersion, `${path}.modelVersion`);
  const promptVersion = validator.nullableString(record.promptVersion, `${path}.promptVersion`);
  const knowledgeVersion = validator.nullableString(record.knowledgeVersion, `${path}.knowledgeVersion`);
  const completedAt = validator.nonEmptyString(record.completedAt, `${path}.completedAt`);
  if (completedAt && !isIsoDateTime(completedAt)) validator.issue(`${path}.completedAt`, "invalid_datetime", "Expected a valid ISO datetime with timezone.");
  return provider && modelName && modelVersion !== undefined && promptVersion !== undefined && knowledgeVersion !== undefined
    && completedAt && isIsoDateTime(completedAt)
    ? { provider, modelName, modelVersion, promptVersion, knowledgeVersion, completedAt }
    : null;
}

export function validateAIObservationResponse(
  value: unknown,
  request: AIAnalysisRequestDto,
): ValidationResult<AIObservationResponseDto> {
  const validator = new ResponseValidator();
  const record = validator.record(value, "$", ["analysisId", "observations", "referenceMatches", "modelExecution", "contractVersion"]);
  if (!record) return { success: false, issues: validator.issues };

  const analysisId = validator.nonEmptyString(record.analysisId, "$.analysisId");
  if (analysisId && analysisId !== request.analysisId) validator.issue("$.analysisId", "analysis_id_mismatch", "Response analysisId must match the request.");
  const contractVersion = validator.nonEmptyString(record.contractVersion, "$.contractVersion");
  if (contractVersion && contractVersion !== request.contractVersion) validator.issue("$.contractVersion", "contract_version_mismatch", "Response contractVersion must match the request.");

  const requestImageById = new Map(request.images.map((image) => [image.imageId, image]));
  const allowedReferenceIds = new Set([
    ...request.references.officialProductReferences.map((reference) => reference.referenceId),
    ...request.references.reviewedCases.map((reviewedCase) => reviewedCase.caseId),
  ]);
  const observationValues = validator.array(record.observations, "$.observations");
  if (observationValues && observationValues.length !== request.images.length) validator.issue("$.observations", "observation_count_mismatch", "Observation count must match request image count.");
  const observations = observationValues?.map((item, index) => parseObservation(item, `$.observations[${index}]`, validator, allowedReferenceIds)) ?? null;
  if (observations) {
    validator.unique(
      observations.flatMap((item, index) => item ? [{ value: item.imageId, index }] : []),
      (index) => `$.observations[${index}].imageId`,
    );
    observations.forEach((observation, index) => {
      if (!observation) return;
      const requestImage = requestImageById.get(observation.imageId);
      if (!requestImage) validator.issue(`$.observations[${index}].imageId`, "unknown_image_id", "Image ID was not included in the request.");
      else if (observation.evidenceKey !== requestImage.evidenceKey) validator.issue(`$.observations[${index}].evidenceKey`, "evidence_key_mismatch", "Observation evidenceKey must match the request image.");
      validateObservationGrounding(observation, index, request, validator);
    });
    const observedIds = new Set(observations.flatMap((observation) => observation ? [observation.imageId] : []));
    request.images.forEach((image, index) => {
      if (!observedIds.has(image.imageId)) validator.issue(`$.observations`, "missing_observation", `Missing observation for request image ${image.imageId} at request index ${index}.`);
    });
  }

  const matchValues = validator.array(record.referenceMatches, "$.referenceMatches");
  const referenceMatches = matchValues?.map((item, index) => parseReferenceMatch(item, `$.referenceMatches[${index}]`, validator)) ?? null;
  if (referenceMatches) {
    validator.unique(
      referenceMatches.flatMap((item, index) => item ? [{ value: item.caseId, index }] : []),
      (index) => `$.referenceMatches[${index}].caseId`,
    );
    const allowedCaseIds = new Set(request.references.reviewedCases.map((reviewedCase) => reviewedCase.caseId));
    referenceMatches.forEach((match, matchIndex) => {
      if (!match) return;
      if (!allowedCaseIds.has(match.caseId)) validator.issue(`$.referenceMatches[${matchIndex}].caseId`, "unknown_case_id", "Case ID was not included in reviewedCases.");
      match.imageIds.forEach((imageId, imageIndex) => {
        if (!requestImageById.has(imageId)) validator.issue(`$.referenceMatches[${matchIndex}].imageIds[${imageIndex}]`, "unknown_image_id", "Image ID was not included in the request.");
      });
      match.signalCodes.forEach((signalCode, signalIndex) => {
        const matchingSignals = observations?.flatMap((observation) => (
          observation && match.imageIds.includes(observation.imageId)
            ? observation.signals.filter((signal) => signal.signalCode === signalCode)
            : []
        )) ?? [];
        const signalPath = `$.referenceMatches[${matchIndex}].signalCodes[${signalIndex}]`;
        if (matchingSignals.length === 0) {
          validator.issue(signalPath, "unknown_signal_code", "Signal code is not present on the matched observations.");
        } else if (!matchingSignals.some((signal) => signal.referenceIds.includes(match.caseId))) {
          validator.issue(signalPath, "case_signal_not_linked", "Signal code is not linked to the matched case.");
        }
      });
    });
  }

  const modelExecution = parseModelExecution(record.modelExecution, "$.modelExecution", validator);
  if (validator.issues.length > 0 || !analysisId || !contractVersion || !observations
    || observations.some((observation) => observation === null) || !referenceMatches
    || referenceMatches.some((match) => match === null) || !modelExecution) {
    return { success: false, issues: validator.issues };
  }
  return {
    success: true,
    data: {
      analysisId,
      observations: observations as AIImageObservation[],
      referenceMatches: referenceMatches as AIReferenceMatch[],
      modelExecution,
      contractVersion,
    },
  };
}

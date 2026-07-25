import {
  CASE_LABEL_VALUES,
  EVIDENCE_STRENGTH_VALUES,
  IMAGE_REQUIREMENT_VALUES,
  OBJECT_ROLE_VALUES,
  REFERENCE_IMAGE_ROLE_VALUES,
  getImageRequirement,
  isEvidenceKey,
  type CaseLabel,
  type EvidenceStrength,
  type ImageRequirement,
  type ObjectRole,
  type ReferenceImageRole,
} from "./common.ts";
import {
  OFFICIAL_REFERENCE_SOURCE_TYPE_VALUES,
  PRODUCT_RELEASE_TYPE_VALUES,
  SUPPORTED_IMAGE_MIME_TYPE_VALUES,
  type AIAnalysisRequestDto,
  type AIImageInput,
  type AIProductContext,
  type AIReferenceContext,
  type AssetReference,
  type ExpectedAccessory,
  type LocalizedNames,
  type OfficialProductReference,
  type OfficialReferenceSourceType,
  type ProductRelease,
  type ProductReleaseType,
  type ReferenceObservation,
  type ReviewedCase,
  type ReviewedCaseAsset,
  type SupportedImageMimeType,
} from "./ai-analysis-request.ts";

export type ValidationIssue = {
  path: string;
  code: string;
  message: string;
};

export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; issues: ValidationIssue[] };

type RecordValue = Record<string, unknown>;

const assetTypeValues = ["internalReference"] as const;

class RequestValidator {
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

  nonEmptyString(value: unknown, path: string): string | null {
    if (typeof value !== "string") {
      this.issue(path, "non_empty_string", "Expected a non-empty string.");
      return null;
    }
    const normalized = value.trim();
    if (normalized.length === 0) {
      this.issue(path, "non_empty_string", "Expected a non-empty string.");
      return null;
    }
    return normalized;
  }

  nullableString(value: unknown, path: string): string | null | undefined {
    if (value === null) return null;
    return this.nonEmptyString(value, path) ?? undefined;
  }

  array(value: unknown, path: string): unknown[] | null {
    if (!Array.isArray(value)) {
      this.issue(path, "invalid_type", "Expected an array.");
      return null;
    }
    return value;
  }

  enumValue<T extends string>(value: unknown, values: readonly T[], path: string): T | null {
    if (typeof value !== "string" || !values.includes(value as T)) {
      this.issue(path, "invalid_enum", `Expected one of: ${values.join(", ")}.`);
      return null;
    }
    return value as T;
  }

  unique(
    items: readonly { value: string; index: number }[],
    pathForIndex: (index: number) => string,
  ) {
    const firstIndex = new Map<string, number>();
    items.forEach(({ value, index }) => {
      const previous = firstIndex.get(value);
      if (previous === undefined) firstIndex.set(value, index);
      else this.issue(pathForIndex(index), "duplicate", `Duplicate value also used at index ${previous}.`);
    });
  }
}

function parseAsset(value: unknown, path: string, validator: RequestValidator): AssetReference | null {
  const record = validator.record(value, path, ["type", "referenceId"]);
  if (!record) return null;
  const type = validator.enumValue(record.type, assetTypeValues, `${path}.type`);
  const referenceId = validator.nonEmptyString(record.referenceId, `${path}.referenceId`);
  return type && referenceId ? { type, referenceId } : null;
}

function parseLocalizedNames(value: unknown, path: string, validator: RequestValidator): LocalizedNames | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    validator.issue(path, "invalid_type", "Expected an object.");
    return null;
  }
  const record = value as RecordValue;
  const result: LocalizedNames = {};
  for (const key of Object.keys(record)) {
    if (key !== "ko" && key !== "en" && key !== "ja") {
      validator.issue(`${path}.${key}`, "unknown_field", "Unknown locale.");
      continue;
    }
    const localized = validator.nonEmptyString(record[key], `${path}.${key}`);
    if (localized) result[key] = localized;
  }
  return result;
}

function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return false;
  if (!match[3]) return true;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseRelease(value: unknown, path: string, validator: RequestValidator): ProductRelease | null | undefined {
  if (value === null) return null;
  const record = validator.record(value, path, ["type", "releasedAt"]);
  if (!record) return undefined;
  const type = validator.enumValue<ProductReleaseType>(record.type, PRODUCT_RELEASE_TYPE_VALUES, `${path}.type`);
  let releasedAt: string | null | undefined;
  if (record.releasedAt === null) releasedAt = null;
  else {
    const date = validator.nonEmptyString(record.releasedAt, `${path}.releasedAt`);
    if (date && isValidCalendarDate(date)) releasedAt = date;
    else if (date) validator.issue(`${path}.releasedAt`, "invalid_date", "Expected YYYY-MM or YYYY-MM-DD.");
  }
  return type && releasedAt !== undefined ? { type, releasedAt } : undefined;
}

function parseAccessory(value: unknown, path: string, validator: RequestValidator): ExpectedAccessory | null {
  const record = validator.record(value, path, ["accessoryId", "name", "quantity", "required"]);
  if (!record) return null;
  const accessoryId = validator.nonEmptyString(record.accessoryId, `${path}.accessoryId`);
  const name = validator.nonEmptyString(record.name, `${path}.name`);
  let quantity: number | null | undefined;
  if (record.quantity === null) quantity = null;
  else if (Number.isInteger(record.quantity) && Number(record.quantity) >= 1) quantity = Number(record.quantity);
  else validator.issue(`${path}.quantity`, "invalid_quantity", "Expected null or an integer greater than or equal to 1.");
  let required: boolean | null | undefined;
  if (record.required === null || typeof record.required === "boolean") required = record.required;
  else validator.issue(`${path}.required`, "invalid_type", "Expected boolean or null.");
  return accessoryId && name && quantity !== undefined && required !== undefined
    ? { accessoryId, name, quantity, required }
    : null;
}

function parseProduct(value: unknown, path: string, validator: RequestValidator): AIProductContext | null {
  const keys = ["productId", "nendoroidNumber", "name", "localizedNames", "characterName", "seriesName", "manufacturer", "edition", "release", "janCode", "expectedAccessories"];
  const record = validator.record(value, path, keys);
  if (!record) return null;
  const productId = validator.nonEmptyString(record.productId, `${path}.productId`);
  const nendoroidNumber = validator.nonEmptyString(record.nendoroidNumber, `${path}.nendoroidNumber`);
  const name = validator.nonEmptyString(record.name, `${path}.name`);
  const localizedNames = parseLocalizedNames(record.localizedNames, `${path}.localizedNames`, validator);
  const characterName = validator.nonEmptyString(record.characterName, `${path}.characterName`);
  const seriesName = validator.nullableString(record.seriesName, `${path}.seriesName`);
  const manufacturer = validator.nonEmptyString(record.manufacturer, `${path}.manufacturer`);
  const edition = validator.nullableString(record.edition, `${path}.edition`);
  const release = parseRelease(record.release, `${path}.release`, validator);
  const janCode = validator.nullableString(record.janCode, `${path}.janCode`);
  const accessoryValues = validator.array(record.expectedAccessories, `${path}.expectedAccessories`);
  const expectedAccessories = accessoryValues?.map((item, index) => parseAccessory(item, `${path}.expectedAccessories[${index}]`, validator)) ?? null;
  if (expectedAccessories) {
    validator.unique(
      expectedAccessories.flatMap((item, index) => item ? [{ value: item.accessoryId, index }] : []),
      (index) => `${path}.expectedAccessories[${index}].accessoryId`,
    );
  }
  if (!productId || !nendoroidNumber || !name || !localizedNames || !characterName || seriesName === undefined
    || !manufacturer || edition === undefined || release === undefined || janCode === undefined
    || !expectedAccessories || expectedAccessories.some((item) => item === null)) return null;
  return { productId, nendoroidNumber, name, localizedNames, characterName, seriesName, manufacturer, edition, release, janCode, expectedAccessories: expectedAccessories as ExpectedAccessory[] };
}

function parseImage(value: unknown, path: string, validator: RequestValidator): AIImageInput | null {
  const record = validator.record(value, path, ["imageId", "evidenceKey", "requirement", "mimeType", "asset"]);
  if (!record) return null;
  const imageId = validator.nonEmptyString(record.imageId, `${path}.imageId`);
  let evidenceKey = null;
  if (isEvidenceKey(record.evidenceKey)) evidenceKey = record.evidenceKey;
  else validator.issue(`${path}.evidenceKey`, "invalid_evidence_key", "Unknown evidence key.");
  const requirement = validator.enumValue<ImageRequirement>(record.requirement, IMAGE_REQUIREMENT_VALUES, `${path}.requirement`);
  if (evidenceKey && requirement && getImageRequirement(evidenceKey) !== requirement) {
    validator.issue(`${path}.requirement`, "requirement_mismatch", `Expected ${getImageRequirement(evidenceKey)} for ${evidenceKey}.`);
  }
  const mimeType = validator.enumValue<SupportedImageMimeType>(record.mimeType, SUPPORTED_IMAGE_MIME_TYPE_VALUES, `${path}.mimeType`);
  const asset = parseAsset(record.asset, `${path}.asset`, validator);
  return imageId && evidenceKey && requirement && getImageRequirement(evidenceKey) === requirement && mimeType && asset
    ? { imageId, evidenceKey, requirement, mimeType, asset }
    : null;
}

function parseObservation(value: unknown, path: string, validator: RequestValidator): ReferenceObservation | null {
  const record = validator.record(value, path, ["referenceObservationId", "evidenceKey", "signalCode", "objectRole", "description"]);
  if (!record) return null;
  const referenceObservationId = validator.nonEmptyString(record.referenceObservationId, `${path}.referenceObservationId`);
  let evidenceKey = null;
  if (isEvidenceKey(record.evidenceKey)) evidenceKey = record.evidenceKey;
  else validator.issue(`${path}.evidenceKey`, "invalid_evidence_key", "Unknown evidence key.");
  const signalCode = validator.nonEmptyString(record.signalCode, `${path}.signalCode`);
  const objectRole = validator.enumValue<ObjectRole>(record.objectRole, OBJECT_ROLE_VALUES, `${path}.objectRole`);
  const description = validator.nonEmptyString(record.description, `${path}.description`);
  return referenceObservationId && evidenceKey && signalCode && objectRole && description
    ? { referenceObservationId, evidenceKey, signalCode, objectRole, description }
    : null;
}

function parseObservations(value: unknown, path: string, validator: RequestValidator): ReferenceObservation[] | null {
  const values = validator.array(value, path);
  if (!values) return null;
  const observations = values.map((item, index) => parseObservation(item, `${path}[${index}]`, validator));
  validator.unique(
    observations.flatMap((item, index) => item ? [{ value: item.referenceObservationId, index }] : []),
    (index) => `${path}[${index}].referenceObservationId`,
  );
  return observations.some((item) => item === null) ? null : observations as ReferenceObservation[];
}

function parseHttpUrl(value: unknown, path: string, validator: RequestValidator): string | null | undefined {
  if (value === null) return null;
  const sourceUrl = validator.nonEmptyString(value, path);
  if (!sourceUrl) return undefined;
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return sourceUrl;
  } catch { /* reported below */ }
  validator.issue(path, "invalid_url", "Expected an HTTP or HTTPS URL.");
  return undefined;
}

function parseOfficialReference(value: unknown, path: string, validator: RequestValidator): OfficialProductReference | null {
  const record = validator.record(value, path, ["referenceId", "sourceType", "sourceUrl", "imageRole", "edition", "asset", "observations"]);
  if (!record) return null;
  const referenceId = validator.nonEmptyString(record.referenceId, `${path}.referenceId`);
  const sourceType = validator.enumValue<OfficialReferenceSourceType>(record.sourceType, OFFICIAL_REFERENCE_SOURCE_TYPE_VALUES, `${path}.sourceType`);
  const sourceUrl = parseHttpUrl(record.sourceUrl, `${path}.sourceUrl`, validator);
  const imageRole = validator.enumValue<ReferenceImageRole>(record.imageRole, REFERENCE_IMAGE_ROLE_VALUES, `${path}.imageRole`);
  const edition = validator.nullableString(record.edition, `${path}.edition`);
  const asset = record.asset === null ? null : parseAsset(record.asset, `${path}.asset`, validator);
  const observations = parseObservations(record.observations, `${path}.observations`, validator);
  return referenceId && sourceType && sourceUrl !== undefined && imageRole && edition !== undefined && asset !== undefined && observations
    ? { referenceId, sourceType, sourceUrl, imageRole, edition, asset, observations }
    : null;
}

function parseCaseAsset(value: unknown, path: string, validator: RequestValidator): ReviewedCaseAsset | null {
  const record = validator.record(value, path, ["assetId", "imageRole", "objectRole", "asset"]);
  if (!record) return null;
  const assetId = validator.nonEmptyString(record.assetId, `${path}.assetId`);
  const imageRole = validator.enumValue<ReferenceImageRole>(record.imageRole, REFERENCE_IMAGE_ROLE_VALUES, `${path}.imageRole`);
  const objectRole = validator.enumValue<ObjectRole>(record.objectRole, OBJECT_ROLE_VALUES, `${path}.objectRole`);
  const asset = parseAsset(record.asset, `${path}.asset`, validator);
  return assetId && imageRole && objectRole && asset ? { assetId, imageRole, objectRole, asset } : null;
}

function parseReviewedCase(value: unknown, path: string, validator: RequestValidator): ReviewedCase | null {
  const record = validator.record(value, path, ["caseId", "productId", "edition", "evidenceStrength", "label", "observations", "assets"]);
  if (!record) return null;
  const caseId = validator.nonEmptyString(record.caseId, `${path}.caseId`);
  const productId = validator.nonEmptyString(record.productId, `${path}.productId`);
  const edition = validator.nullableString(record.edition, `${path}.edition`);
  const evidenceStrength = validator.enumValue<EvidenceStrength>(record.evidenceStrength, EVIDENCE_STRENGTH_VALUES, `${path}.evidenceStrength`);
  const label = validator.enumValue<CaseLabel>(record.label, CASE_LABEL_VALUES, `${path}.label`);
  const observations = parseObservations(record.observations, `${path}.observations`, validator);
  const assetValues = validator.array(record.assets, `${path}.assets`);
  const assets = assetValues?.map((item, index) => parseCaseAsset(item, `${path}.assets[${index}]`, validator)) ?? null;
  if (assets) {
    validator.unique(
      assets.flatMap((item, index) => item ? [{ value: item.assetId, index }] : []),
      (index) => `${path}.assets[${index}].assetId`,
    );
  }
  if (!caseId || !productId || edition === undefined || !evidenceStrength || !label || !observations || !assets || assets.some((item) => item === null)) return null;
  return { caseId, productId, edition, evidenceStrength, label, observations, assets: assets as ReviewedCaseAsset[] };
}

function parseReferences(value: unknown, path: string, validator: RequestValidator): AIReferenceContext | null {
  const record = validator.record(value, path, ["officialProductReferences", "reviewedCases"]);
  if (!record) return null;
  const officialValues = validator.array(record.officialProductReferences, `${path}.officialProductReferences`);
  const officialProductReferences = officialValues?.map((item, index) => parseOfficialReference(item, `${path}.officialProductReferences[${index}]`, validator)) ?? null;
  if (officialProductReferences) {
    validator.unique(
      officialProductReferences.flatMap((item, index) => item ? [{ value: item.referenceId, index }] : []),
      (index) => `${path}.officialProductReferences[${index}].referenceId`,
    );
  }
  const caseValues = validator.array(record.reviewedCases, `${path}.reviewedCases`);
  const reviewedCases = caseValues?.map((item, index) => parseReviewedCase(item, `${path}.reviewedCases[${index}]`, validator)) ?? null;
  if (reviewedCases) {
    validator.unique(
      reviewedCases.flatMap((item, index) => item ? [{ value: item.caseId, index }] : []),
      (index) => `${path}.reviewedCases[${index}].caseId`,
    );
  }
  if (!officialProductReferences || officialProductReferences.some((item) => item === null) || !reviewedCases || reviewedCases.some((item) => item === null)) return null;
  return { officialProductReferences: officialProductReferences as OfficialProductReference[], reviewedCases: reviewedCases as ReviewedCase[] };
}

function isIsoDateTime(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match || !isValidCalendarDate(match[1])) return false;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = Number(match[4]);
  const offsetHour = match[6] === undefined ? 0 : Number(match[6]);
  const offsetMinute = match[7] === undefined ? 0 : Number(match[7]);
  return hour <= 23 && minute <= 59 && second <= 59 && offsetHour <= 23 && offsetMinute <= 59
    && !Number.isNaN(Date.parse(value));
}

export function validateAIAnalysisRequest(value: unknown): ValidationResult<AIAnalysisRequestDto> {
  const validator = new RequestValidator();
  const path = "$";
  const record = validator.record(value, path, ["analysisId", "specimenId", "product", "images", "references", "contractVersion", "policyVersion", "requestedAt"]);
  if (!record) return { success: false, issues: validator.issues };
  const analysisId = validator.nonEmptyString(record.analysisId, "$.analysisId");
  const specimenId = validator.nullableString(record.specimenId, "$.specimenId");
  const product = parseProduct(record.product, "$.product", validator);
  const imageValues = validator.array(record.images, "$.images");
  if (imageValues?.length === 0) validator.issue("$.images", "min_items", "At least one image is required.");
  const images = imageValues?.map((item, index) => parseImage(item, `$.images[${index}]`, validator)) ?? null;
  if (images) {
    validator.unique(
      images.flatMap((item, index) => item ? [{ value: item.imageId, index }] : []),
      (index) => `$.images[${index}].imageId`,
    );
    validator.unique(
      images.flatMap((item, index) => item ? [{ value: item.asset.referenceId, index }] : []),
      (index) => `$.images[${index}].asset.referenceId`,
    );
    const firstEvidenceKeyIndex = new Map<string, number>();
    images.forEach((image, index) => {
      if (!image) return;
      if (firstEvidenceKeyIndex.has(image.evidenceKey)) {
        validator.issue(
          `$.images[${index}].evidenceKey`,
          "duplicate_evidence_key",
          "Only one image is allowed per evidence role.",
        );
      } else {
        firstEvidenceKeyIndex.set(image.evidenceKey, index);
      }
    });
  }
  const references = parseReferences(record.references, "$.references", validator);
  if (product && references) {
    references.reviewedCases.forEach((reviewedCase, index) => {
      if (reviewedCase.productId !== product.productId) {
        validator.issue(
          `$.references.reviewedCases[${index}].productId`,
          "product_mismatch",
          "Reviewed case must belong to the analysis product.",
        );
      }
    });
  }
  const contractVersion = validator.nonEmptyString(record.contractVersion, "$.contractVersion");
  const policyVersion = validator.nonEmptyString(record.policyVersion, "$.policyVersion");
  const requestedAt = validator.nonEmptyString(record.requestedAt, "$.requestedAt");
  if (requestedAt && !isIsoDateTime(requestedAt)) validator.issue("$.requestedAt", "invalid_datetime", "Expected a valid ISO datetime with timezone.");

  if (validator.issues.length > 0 || !analysisId || specimenId === undefined || !product || !images
    || images.length === 0 || images.some((item) => item === null) || !references || !contractVersion
    || !policyVersion || !requestedAt || !isIsoDateTime(requestedAt)) {
    return { success: false, issues: validator.issues };
  }
  return {
    success: true,
    data: {
      analysisId,
      specimenId,
      product,
      images: images as AIImageInput[],
      references,
      contractVersion,
      policyVersion,
      requestedAt,
    },
  };
}

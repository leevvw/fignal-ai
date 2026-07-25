import {
  REQUIRED_EVIDENCE_KEYS,
  type CaseLabel,
  type EvidenceKey,
  type EvidenceStrength,
  type ImageRequirement,
  type ObjectRole,
  type ReferenceImageRole,
} from "./common.ts";

export const PRODUCT_RELEASE_TYPE_VALUES = ["initial", "rerelease"] as const;
export type ProductReleaseType = (typeof PRODUCT_RELEASE_TYPE_VALUES)[number];

export const SUPPORTED_IMAGE_MIME_TYPE_VALUES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;
export type SupportedImageMimeType = (typeof SUPPORTED_IMAGE_MIME_TYPE_VALUES)[number];

export const OFFICIAL_REFERENCE_SOURCE_TYPE_VALUES = [
  "manufacturer",
  "licensor",
  "official_distributor",
] as const;
export type OfficialReferenceSourceType = (typeof OFFICIAL_REFERENCE_SOURCE_TYPE_VALUES)[number];

export type LocalizedNames = {
  ko?: string;
  en?: string;
  ja?: string;
};

export type ProductRelease = {
  type: ProductReleaseType;
  releasedAt: string | null;
};

export type ExpectedAccessory = {
  accessoryId: string;
  name: string;
  quantity: number | null;
  required: boolean | null;
};

export type AIProductContext = {
  productId: string;
  nendoroidNumber: string;
  name: string;
  localizedNames: LocalizedNames;
  characterName: string;
  seriesName: string | null;
  manufacturer: string;
  edition: string | null;
  release: ProductRelease | null;
  janCode: string | null;
  expectedAccessories: ExpectedAccessory[];
};

export type AssetReference = {
  type: "internalReference";
  referenceId: string;
};

export type AIImageInput = {
  imageId: string;
  evidenceKey: EvidenceKey;
  requirement: ImageRequirement;
  mimeType: SupportedImageMimeType;
  asset: AssetReference;
};

export type ReferenceObservation = {
  referenceObservationId: string;
  evidenceKey: EvidenceKey;
  signalCode: string;
  objectRole: ObjectRole;
  description: string;
};

export type OfficialProductReference = {
  referenceId: string;
  sourceType: OfficialReferenceSourceType;
  sourceUrl: string | null;
  imageRole: ReferenceImageRole;
  edition: string | null;
  asset: AssetReference | null;
  observations: ReferenceObservation[];
};

export type ReviewedCaseAsset = {
  assetId: string;
  imageRole: ReferenceImageRole;
  objectRole: ObjectRole;
  asset: AssetReference;
};

export type ReviewedCase = {
  caseId: string;
  productId: string;
  edition: string | null;
  evidenceStrength: EvidenceStrength;
  label: CaseLabel;
  observations: ReferenceObservation[];
  assets: ReviewedCaseAsset[];
};

export type AIReferenceContext = {
  officialProductReferences: OfficialProductReference[];
  reviewedCases: ReviewedCase[];
};

export type AIAnalysisRequestDto = {
  analysisId: string;
  specimenId: string | null;
  product: AIProductContext;
  images: AIImageInput[];
  references: AIReferenceContext;
  contractVersion: string;
  policyVersion: string;
  requestedAt: string;
};

export function getMissingRequiredEvidenceKeys(
  images: readonly AIImageInput[],
): EvidenceKey[] {
  const submittedKeys = new Set<EvidenceKey>(images.map((image) => image.evidenceKey));
  return REQUIRED_EVIDENCE_KEYS.filter((key) => !submittedKeys.has(key));
}

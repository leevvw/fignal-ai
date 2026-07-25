export const REQUIRED_EVIDENCE_KEYS = [
  "boxFront",
  "boxBack",
  "barcode",
  "baseMark",
  "facePaint",
] as const;

export const OPTIONAL_EVIDENCE_KEYS = [
  "figureFull",
  "accessories",
  "purchaseProof",
] as const;

export const EVIDENCE_KEYS = [
  ...REQUIRED_EVIDENCE_KEYS,
  ...OPTIONAL_EVIDENCE_KEYS,
] as const;

export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

export const IMAGE_REQUIREMENT_VALUES = ["required", "optional"] as const;
export type ImageRequirement = (typeof IMAGE_REQUIREMENT_VALUES)[number];

export const OBSERVATION_STATUS_VALUES = ["match", "concern", "unclear"] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUS_VALUES)[number];

export const TEXT_INTEGRITY_VALUES = [
  "coherent",
  "limited_anomaly",
  "garbled",
  "unclear",
  "not_applicable",
] as const;
export type TextIntegrity = (typeof TEXT_INTEGRITY_VALUES)[number];

export const IMAGE_QUALITY_ISSUE_VALUES = [
  "blur",
  "glare",
  "too_dark",
  "overexposed",
  "cropped",
  "low_resolution",
  "obstructed",
  "wrong_view",
  "none",
] as const;
export type ImageQualityIssue = (typeof IMAGE_QUALITY_ISSUE_VALUES)[number];

export const IDENTITY_CHECK_STATUS_VALUES = ["match", "mismatch", "unclear"] as const;
export type IdentityCheckStatus = (typeof IDENTITY_CHECK_STATUS_VALUES)[number];

export const SIGNAL_SEVERITY_VALUES = ["info", "weak", "clear"] as const;
export type SignalSeverity = (typeof SIGNAL_SEVERITY_VALUES)[number];

export const OBJECT_ROLE_VALUES = [
  "authentic",
  "counterfeit",
  "comparison",
  "uncertain",
  "mixed_parts",
] as const;
export type ObjectRole = (typeof OBJECT_ROLE_VALUES)[number];

export const EVIDENCE_STRENGTH_VALUES = [
  "official_confirmed",
  "expert_reviewed",
  "side_by_side_author_asserted",
  // Existing dataset values retained for compatibility. They do not all permit a confirmed label.
  "author_asserted",
  "community_catalog_asserted",
  "community_reference",
  "unreviewed_community_question",
] as const;
export type EvidenceStrength = (typeof EVIDENCE_STRENGTH_VALUES)[number];

export const CASE_LABEL_VALUES = [
  "authentic",
  "counterfeit",
  "comparison",
  "uncertain",
  "mixed_parts",
] as const;
export type CaseLabel = (typeof CASE_LABEL_VALUES)[number];

export const REFERENCE_IMAGE_ROLE_VALUES = [
  "productOverview",
  "boxFront",
  "boxBack",
  "barcode",
  "baseMark",
  "facePaint",
  "figureFull",
  "accessoriesOverview",
] as const;
export type ReferenceImageRole = (typeof REFERENCE_IMAGE_ROLE_VALUES)[number];

const requiredEvidenceKeySet: ReadonlySet<EvidenceKey> = new Set(REQUIRED_EVIDENCE_KEYS);
const optionalEvidenceKeySet: ReadonlySet<EvidenceKey> = new Set(OPTIONAL_EVIDENCE_KEYS);
const evidenceKeySet: ReadonlySet<string> = new Set(EVIDENCE_KEYS);

export function isEvidenceKey(value: unknown): value is EvidenceKey {
  return typeof value === "string" && evidenceKeySet.has(value);
}

export function isRequiredEvidenceKey(key: EvidenceKey): boolean {
  return requiredEvidenceKeySet.has(key);
}

export function isOptionalEvidenceKey(key: EvidenceKey): boolean {
  return optionalEvidenceKeySet.has(key);
}

export function getImageRequirement(key: EvidenceKey): ImageRequirement {
  if (isRequiredEvidenceKey(key)) return "required";
  if (isOptionalEvidenceKey(key)) return "optional";

  return assertNever(key);
}

function assertNever(value: never): never {
  throw new Error(`Unknown evidence key: ${String(value)}`);
}

import type { EvidenceKey } from "./common.ts";

export const TEXT_APPLICABLE_EVIDENCE_KEYS = [
  "boxFront",
  "boxBack",
  "barcode",
  "baseMark",
  "purchaseProof",
] as const satisfies readonly EvidenceKey[];

export const IDENTITY_CORE_EVIDENCE_KEYS = [
  "boxFront",
  "boxBack",
  "barcode",
  "baseMark",
] as const satisfies readonly EvidenceKey[];

const textApplicableEvidenceKeySet: ReadonlySet<EvidenceKey> =
  new Set(TEXT_APPLICABLE_EVIDENCE_KEYS);
const identityCoreEvidenceKeySet: ReadonlySet<EvidenceKey> =
  new Set(IDENTITY_CORE_EVIDENCE_KEYS);

export function isTextApplicableEvidenceKey(key: EvidenceKey): boolean {
  return textApplicableEvidenceKeySet.has(key);
}

export function isIdentityCoreEvidenceKey(key: EvidenceKey): boolean {
  return identityCoreEvidenceKeySet.has(key);
}

import type {
  EvidenceKey,
  IdentityCheckStatus,
  ImageQualityIssue,
  ObservationStatus,
  SignalSeverity,
  TextIntegrity,
} from "./common.ts";

export const REFERENCE_SIMILARITY_VALUES = ["high", "medium", "low"] as const;
export type ReferenceSimilarity = (typeof REFERENCE_SIMILARITY_VALUES)[number];

export const SAFE_CERTAINTY_DISCLAIMER_PATTERNS = [
  /정품\s*인증(?:이\s*아닙니다|을\s*의미하지\s*않습니다)/g,
  /정품\s*보증(?:이\s*아닙니다|을\s*의미하지\s*않습니다)/g,
  /100%\s*정품이라는\s*뜻이\s*아닙니다/g,
  /가품\s*확정(?:이\s*아닙니다|을\s*의미하지\s*않습니다)/g,
  /가품으로\s*확정한\s*결과가\s*아닙니다/g,
  /정품\s*인증이나\s*가품\s*확정을\s*의미하지\s*않습니다/g,
  /this is not an authenticity certification\.?/gi,
  /no authenticity conclusion can be made\.?/gi,
  /this does not confirm that the item is genuine\.?/gi,
  /this does not establish that the item is counterfeit\.?/gi,
  /no clear concern was observed,\s*but authenticity was not determined\.?/gi,
] as const;

export const FORBIDDEN_CERTAINTY_CLAIM_PATTERNS = [
  /정품\s*인증(?:되었|됐)습니다/,
  /정품으로\s*인증됩니다/,
  /정품을\s*보증합니다/,
  /100%\s*정품입니다/,
  /가품으로\s*확정됩니다/,
  /가품\s*확정(?:입니다|이다)/,
  /\bauthentic(?:\s+\w+)?\s+packaging\b/i,
  /\b(?:verified|certified|definitely)\s+authentic\b/i,
  /\bgenuine\s+product\b/i,
  /\b(?:confirmed|definitely)\s+counterfeit\b/i,
  /\b(?:consistent with|matches?|complies? with|conforms? to|meets?)\b[^.!?\n]{0,100}\bofficial\b[^.!?\n]{0,100}\b(?:production|packaging|manufacturer|standards?)\b/i,
] as const;

export function containsForbiddenCertaintyClaim(text: string): boolean {
  const withoutSafeDisclaimers = SAFE_CERTAINTY_DISCLAIMER_PATTERNS.reduce(
    (remaining, pattern) => remaining.replace(pattern, ""),
    text,
  );
  return FORBIDDEN_CERTAINTY_CLAIM_PATTERNS.some((pattern) => pattern.test(withoutSafeDisclaimers));
}

export type NormalizedImageRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type AIImageQuality = {
  readable: boolean;
  issues: ImageQualityIssue[];
  recaptureNeeded: boolean;
};

export type AIIdentityCheck = {
  status: IdentityCheckStatus;
  observedProductNumber: string | null;
  observedProductName: string | null;
  reason: string;
};

export type AIObservationSignal = {
  signalCode: string;
  severity: SignalSeverity;
  region: NormalizedImageRegion | null;
  observedValue: string | null;
  expectedValue: string | null;
  referenceIds: string[];
  modelScore: number | null;
};

export type AIObservationNarrative = {
  title: string;
  visibleEvidence: string;
  reason: string;
  userAction: string | null;
};

export type AIImageObservation = {
  imageId: string;
  evidenceKey: EvidenceKey;
  status: ObservationStatus;
  quality: AIImageQuality;
  identityCheck: AIIdentityCheck;
  textIntegrity: TextIntegrity;
  signals: AIObservationSignal[];
  narrative: AIObservationNarrative;
};

export type AIReferenceMatch = {
  caseId: string;
  similarity: ReferenceSimilarity;
  imageIds: string[];
  signalCodes: string[];
  reason: string;
};

export type AIModelExecution = {
  provider: string;
  modelName: string;
  modelVersion: string | null;
  promptVersion: string | null;
  knowledgeVersion: string | null;
  completedAt: string;
};

export type AIObservationResponseDto = {
  analysisId: string;
  observations: AIImageObservation[];
  referenceMatches: AIReferenceMatch[];
  modelExecution: AIModelExecution;
  contractVersion: string;
};

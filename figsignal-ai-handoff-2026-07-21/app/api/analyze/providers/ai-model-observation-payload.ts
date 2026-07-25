import type {
  EvidenceKey,
  ImageQualityIssue,
  TextIntegrity,
} from "../contracts/common.ts";
import type {
  NormalizedImageRegion,
  ReferenceSimilarity,
} from "../contracts/ai-observation-response.ts";
import type {
  ModelCandidateSignalCode,
  ModelCandidateSignalSeverity,
  ModelTextReadingCompleteness,
  ModelTextReadingKind,
} from "./ai-model-observation-registry.ts";

export const AI_MODEL_OBSERVATION_PAYLOAD_KEYS = [
  "observations",
  "referenceMatches",
] as const;

export const AI_MODEL_IMAGE_OBSERVATION_KEYS = [
  "imageId",
  "evidenceKey",
  "quality",
  "identity",
  "textIntegrity",
  "textReadings",
  "signals",
] as const;

export const AI_MODEL_IMAGE_QUALITY_KEYS = [
  "readable",
  "issues",
] as const;

export const AI_MODEL_IDENTITY_KEYS = [
  "observedProductNumber",
  "observedProductName",
] as const;

export const AI_MODEL_TEXT_READING_KEYS = [
  "kind",
  "value",
  "completeness",
  "region",
] as const;

export const AI_MODEL_SIGNAL_KEYS = [
  "signalCode",
  "severity",
  "region",
  "observedValue",
  "expectedValue",
  "referenceIds",
] as const;

export const AI_MODEL_REFERENCE_MATCH_KEYS = [
  "caseId",
  "similarity",
  "imageIds",
  "signalCodes",
] as const;

export type AIModelObservationPayloadKey =
  (typeof AI_MODEL_OBSERVATION_PAYLOAD_KEYS)[number];
export type AIModelImageObservationKey =
  (typeof AI_MODEL_IMAGE_OBSERVATION_KEYS)[number];
export type AIModelImageQualityKey =
  (typeof AI_MODEL_IMAGE_QUALITY_KEYS)[number];
export type AIModelIdentityKey =
  (typeof AI_MODEL_IDENTITY_KEYS)[number];
export type AIModelTextReadingKey =
  (typeof AI_MODEL_TEXT_READING_KEYS)[number];
export type AIModelSignalKey =
  (typeof AI_MODEL_SIGNAL_KEYS)[number];
export type AIModelReferenceMatchKey =
  (typeof AI_MODEL_REFERENCE_MATCH_KEYS)[number];

export type AIModelImageQuality = {
  readable: boolean;
  issues: ImageQualityIssue[];
};

export type AIModelIdentityObservation = {
  observedProductNumber: string | null;
  observedProductName: string | null;
};

export type AIModelTextReading = {
  kind: ModelTextReadingKind;
  value: string;
  completeness: ModelTextReadingCompleteness;
  region: NormalizedImageRegion | null;
};

export type AIModelObservationSignal = {
  signalCode: ModelCandidateSignalCode;
  severity: ModelCandidateSignalSeverity;
  region: NormalizedImageRegion | null;
  observedValue: string | null;
  expectedValue: null;
  referenceIds: string[];
};

export type AIModelImageObservation = {
  imageId: string;
  evidenceKey: EvidenceKey;
  quality: AIModelImageQuality;
  identity: AIModelIdentityObservation;
  textIntegrity: TextIntegrity;
  textReadings: AIModelTextReading[];
  signals: AIModelObservationSignal[];
};

export type AIModelReferenceMatch = {
  caseId: string;
  similarity: ReferenceSimilarity;
  imageIds: string[];
  signalCodes: ModelCandidateSignalCode[];
};

export type AIModelObservationPayload = {
  observations: AIModelImageObservation[];
  referenceMatches: AIModelReferenceMatch[];
};

import type {
  EvidenceKey,
  ImageQualityIssue,
  SignalSeverity,
  TextIntegrity,
} from "../contracts/common.ts";
import type {
  NormalizedImageRegion,
  ReferenceSimilarity,
} from "../contracts/ai-observation-response.ts";
import type {
  ModelTextReadingCompleteness,
} from "./ai-model-observation-registry.ts";

export type AIStructuralModelImageQuality = {
  readable: boolean;
  issues: ImageQualityIssue[];
};

export type AIStructuralModelIdentityObservation = {
  observedProductNumber: string | null;
  observedProductName: string | null;
};

export type AIStructuralModelTextReading = {
  kind: string;
  value: string;
  completeness: ModelTextReadingCompleteness;
  region: NormalizedImageRegion | null;
};

export type AIStructuralModelObservationSignal = {
  signalCode: string;
  severity: SignalSeverity;
  region: NormalizedImageRegion | null;
  observedValue: string | null;
  expectedValue: string | null;
  referenceIds: string[];
};

export type AIStructuralModelImageObservation = {
  imageId: string;
  evidenceKey: EvidenceKey;
  quality: AIStructuralModelImageQuality;
  identity: AIStructuralModelIdentityObservation;
  textIntegrity: TextIntegrity;
  textReadings: AIStructuralModelTextReading[];
  signals: AIStructuralModelObservationSignal[];
};

export type AIStructuralModelReferenceMatch = {
  caseId: string;
  similarity: ReferenceSimilarity;
  imageIds: string[];
  signalCodes: string[];
};

export type AIStructuralModelObservationPayload = {
  observations: AIStructuralModelImageObservation[];
  referenceMatches: AIStructuralModelReferenceMatch[];
};

import type {
  AIImageObservation,
  AIReferenceMatch,
} from "../contracts/ai-observation-response.ts";

export type AIObservationPayload = {
  observations: AIImageObservation[];
  referenceMatches: AIReferenceMatch[];
};

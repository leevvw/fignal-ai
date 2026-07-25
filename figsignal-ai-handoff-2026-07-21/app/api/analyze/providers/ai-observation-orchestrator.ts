import type {
  AIAnalysisRequestDto,
} from "../contracts/ai-analysis-request.ts";
import type {
  AIModelExecution,
  AIObservationResponseDto,
} from "../contracts/ai-observation-response.ts";
import {
  validateAIObservationResponse,
} from "../contracts/ai-observation-response-validator.ts";
import {
  assembleAIImageObservations,
} from "./ai-image-observation-assembler.ts";
import {
  sanitizeAIModelObservationPayload,
} from "./ai-model-observation-sanitizer.ts";
import {
  validateAIModelObservationStructuralPayload,
} from "./ai-model-observation-structural-validator.ts";
import {
  assembleAIObservationResponse,
} from "./ai-observation-response-assembler.ts";
import {
  AIProviderError,
  createAIProviderDiagnostic,
  type SafeValidationDiagnostic,
} from "./ai-provider.ts";
import {
  assembleAIReferenceMatches,
} from "./ai-reference-match-assembler.ts";
import {
  deriveObservationIdentityDecisions,
} from "./observation-identity-policy.ts";
import {
  composeObservationNarratives,
} from "./observation-narrative-composer.ts";
import {
  deriveObservationRecaptureDecisions,
} from "./observation-recapture-policy.ts";
import {
  assembleObservationSignals,
} from "./observation-signal-assembler.ts";
import {
  deriveObservationStatusDecisions,
} from "./observation-status-policy.ts";
import {
  deriveServerObservationSignals,
  findAmbiguousCompleteReadings,
} from "./server-derived-observation-signals.ts";

export type AIObservationOrchestrationResult = {
  response: AIObservationResponseDto;
  recoverableIssues: SafeValidationDiagnostic[];
};

export function orchestrateAIObservationResponse(
  rawPayload: unknown,
  request: AIAnalysisRequestDto,
  modelExecution: AIModelExecution,
): AIObservationOrchestrationResult {
  try {
    const structural = validateAIModelObservationStructuralPayload(
      rawPayload,
      request,
    );
    if (!structural.success) {
      throw new AIProviderError(
        "invalid_response",
        "Provider returned an invalid observation payload.",
        {
          cause: structural.fatalIssues,
          diagnostic: createAIProviderDiagnostic(
            "payload_validation",
            structural.fatalIssues,
          ),
        },
      );
    }

    const sanitized = sanitizeAIModelObservationPayload(structural.data);
    const payload = sanitized.data;
    const derivedSignals = deriveServerObservationSignals(payload, request);
    const ambiguities = findAmbiguousCompleteReadings(payload);
    const identityDecisions = deriveObservationIdentityDecisions(
      payload,
      request,
      derivedSignals,
      ambiguities,
    );
    const recaptureDecisions = deriveObservationRecaptureDecisions(payload);
    const statusDecisions = deriveObservationStatusDecisions(
      payload,
      derivedSignals,
      identityDecisions,
      recaptureDecisions,
    );
    const assembledSignals = assembleObservationSignals(
      payload,
      derivedSignals,
    );
    const narratives = composeObservationNarratives(
      payload,
      assembledSignals,
      identityDecisions,
      recaptureDecisions,
      statusDecisions,
    );
    const observations = assembleAIImageObservations(
      payload,
      assembledSignals,
      identityDecisions,
      recaptureDecisions,
      statusDecisions,
      narratives,
    );
    const referenceMatches = assembleAIReferenceMatches(
      payload,
      observations,
    );
    const response = assembleAIObservationResponse(
      request,
      observations,
      referenceMatches,
      modelExecution,
    );
    const validationResult = validateAIObservationResponse(response, request);
    if (!validationResult.success) {
      throw new AIProviderError(
        "invalid_response",
        "Provider response failed final contract validation.",
        {
          cause: validationResult.issues,
          diagnostic: createAIProviderDiagnostic(
            "response_validation",
            validationResult.issues,
          ),
        },
      );
    }

    return {
      response: validationResult.data,
      recoverableIssues: sanitized.recoverableIssues.map((issue) => ({
        path: issue.path,
        code: issue.code,
      })),
    };
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    throw new AIProviderError(
      "internal_error",
      "Observation processing failed.",
      { cause: error },
    );
  }
}

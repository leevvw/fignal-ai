import type {
  AIAnalysisRequestDto,
} from "../contracts/ai-analysis-request.ts";
import type {
  AIImageObservation,
  AIModelExecution,
  AIObservationResponseDto,
  AIObservationSignal,
  AIReferenceMatch,
} from "../contracts/ai-observation-response.ts";

function copySignal(signal: AIObservationSignal): AIObservationSignal {
  return {
    signalCode: signal.signalCode,
    severity: signal.severity,
    region: signal.region
      ? {
          x: signal.region.x,
          y: signal.region.y,
          width: signal.region.width,
          height: signal.region.height,
        }
      : null,
    observedValue: signal.observedValue,
    expectedValue: signal.expectedValue,
    referenceIds: [...signal.referenceIds],
    modelScore: signal.modelScore,
  };
}

function copyObservation(
  observation: AIImageObservation,
): AIImageObservation {
  return {
    imageId: observation.imageId,
    evidenceKey: observation.evidenceKey,
    status: observation.status,
    quality: {
      readable: observation.quality.readable,
      issues: [...observation.quality.issues],
      recaptureNeeded: observation.quality.recaptureNeeded,
    },
    identityCheck: {
      status: observation.identityCheck.status,
      observedProductNumber: observation.identityCheck.observedProductNumber,
      observedProductName: observation.identityCheck.observedProductName,
      reason: observation.identityCheck.reason,
    },
    textIntegrity: observation.textIntegrity,
    signals: observation.signals.map(copySignal),
    narrative: {
      title: observation.narrative.title,
      visibleEvidence: observation.narrative.visibleEvidence,
      reason: observation.narrative.reason,
      userAction: observation.narrative.userAction,
    },
  };
}

function copyReferenceMatch(match: AIReferenceMatch): AIReferenceMatch {
  return {
    caseId: match.caseId,
    similarity: match.similarity,
    imageIds: [...match.imageIds],
    signalCodes: [...match.signalCodes],
    reason: match.reason,
  };
}

function copyModelExecution(
  modelExecution: AIModelExecution,
): AIModelExecution {
  return {
    provider: modelExecution.provider,
    modelName: modelExecution.modelName,
    modelVersion: modelExecution.modelVersion,
    promptVersion: modelExecution.promptVersion,
    knowledgeVersion: modelExecution.knowledgeVersion,
    completedAt: modelExecution.completedAt,
  };
}

export function assembleAIObservationResponse(
  request: AIAnalysisRequestDto,
  observations: readonly AIImageObservation[],
  referenceMatches: readonly AIReferenceMatch[],
  modelExecution: AIModelExecution,
): AIObservationResponseDto {
  return {
    analysisId: request.analysisId,
    observations: observations.map(copyObservation),
    referenceMatches: referenceMatches.map(copyReferenceMatch),
    modelExecution: copyModelExecution(modelExecution),
    contractVersion: request.contractVersion,
  };
}

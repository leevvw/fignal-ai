import type { AIAnalysisRequestDto } from "../contracts/ai-analysis-request.ts";
import type {
  ValidationIssue,
  ValidationResult,
} from "../contracts/ai-analysis-request-validator.ts";
import { validateAIObservationResponse } from "../contracts/ai-observation-response-validator.ts";
import type { AIObservationPayload } from "./ai-observation-payload.ts";

type RecordValue = Record<string, unknown>;

const payloadKeys = ["observations", "referenceMatches"] as const;

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function validateAIObservationPayload(
  value: unknown,
  request: AIAnalysisRequestDto,
): ValidationResult<AIObservationPayload> {
  if (!isRecord(value)) {
    return {
      success: false,
      issues: [{ path: "$", code: "invalid_type", message: "Expected an object." }],
    };
  }

  const issues: ValidationIssue[] = [];
  const allowedKeys = new Set<string>(payloadKeys);
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      issues.push({ path: `$.${key}`, code: "unknown_field", message: "Unknown field." });
    }
  }
  for (const key of payloadKeys) {
    if (!Object.hasOwn(value, key)) {
      issues.push({ path: `$.${key}`, code: "required", message: "Required field is missing." });
    }
  }

  if (!Object.hasOwn(value, "observations") || !Object.hasOwn(value, "referenceMatches")) {
    return { success: false, issues };
  }

  const responseResult = validateAIObservationResponse(
    {
      analysisId: request.analysisId,
      observations: value.observations,
      referenceMatches: value.referenceMatches,
      modelExecution: {
        provider: "payload-validator",
        modelName: "payload-validator-scaffold",
        modelVersion: null,
        promptVersion: null,
        knowledgeVersion: null,
        completedAt: "2000-01-01T00:00:00Z",
      },
      contractVersion: request.contractVersion,
    },
    request,
  );

  if (!responseResult.success) {
    return { success: false, issues: [...issues, ...responseResult.issues] };
  }
  if (issues.length > 0) return { success: false, issues };

  return {
    success: true,
    data: {
      observations: responseResult.data.observations,
      referenceMatches: responseResult.data.referenceMatches,
    },
  };
}

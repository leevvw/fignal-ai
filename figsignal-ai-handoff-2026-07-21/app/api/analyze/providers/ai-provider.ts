import type { AIAnalysisRequestDto } from "../contracts/ai-analysis-request.ts";
import type { AIObservationResponseDto } from "../contracts/ai-observation-response.ts";

export interface AIProvider {
  analyze(request: AIAnalysisRequestDto): Promise<AIObservationResponseDto>;
}

export const AI_PROVIDER_ERROR_CODE_VALUES = [
  "not_configured",
  "authentication_failed",
  "rate_limited",
  "timeout",
  "unavailable",
  "invalid_response",
  "internal_error",
] as const;

export type AIProviderErrorCode = (typeof AI_PROVIDER_ERROR_CODE_VALUES)[number];

export const AI_PROVIDER_DIAGNOSTIC_STAGE_VALUES = [
  "request_submission",
  "response_parsing",
  "payload_validation",
  "response_validation",
] as const;

export type AIProviderDiagnosticStage =
  (typeof AI_PROVIDER_DIAGNOSTIC_STAGE_VALUES)[number];

export type SafeValidationDiagnostic = {
  path: string;
  code: string;
};

export type AIProviderDiagnostic = {
  stage: AIProviderDiagnosticStage;
  issues: SafeValidationDiagnostic[];
};

const MAX_DIAGNOSTIC_ISSUES = 20;
const MAX_DIAGNOSTIC_PATH_LENGTH = 256;
const SAFE_VALIDATION_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SAFE_VALIDATION_PATH_FIELDS = new Set([
  "analysisId",
  "observations",
  "imageId",
  "evidenceKey",
  "status",
  "quality",
  "readable",
  "issues",
  "recaptureNeeded",
  "identity",
  "identityCheck",
  "observedProductNumber",
  "observedProductName",
  "reason",
  "textIntegrity",
  "textReadings",
  "kind",
  "value",
  "completeness",
  "signals",
  "signalCode",
  "severity",
  "region",
  "x",
  "y",
  "width",
  "height",
  "observedValue",
  "expectedValue",
  "referenceIds",
  "modelScore",
  "narrative",
  "title",
  "visibleEvidence",
  "userAction",
  "referenceMatches",
  "caseId",
  "similarity",
  "imageIds",
  "signalCodes",
  "modelExecution",
  "provider",
  "modelName",
  "modelVersion",
  "promptVersion",
  "knowledgeVersion",
  "completedAt",
  "contractVersion",
]);

function sanitizeValidationPath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("$") || value.length > 2048) {
    return "$";
  }

  let cursor = 1;
  let safePath = "$";
  while (cursor < value.length) {
    if (value[cursor] === ".") {
      const fieldMatch = /^\.([A-Za-z][A-Za-z0-9]*)/.exec(value.slice(cursor));
      if (!fieldMatch || !SAFE_VALIDATION_PATH_FIELDS.has(fieldMatch[1])) return safePath;
      const next = `${safePath}.${fieldMatch[1]}`;
      if (next.length > MAX_DIAGNOSTIC_PATH_LENGTH) return "$";
      safePath = next;
      cursor += fieldMatch[0].length;
      continue;
    }
    if (value[cursor] === "[") {
      const indexMatch = /^\[(\d{1,6})\]/.exec(value.slice(cursor));
      if (!indexMatch) return safePath;
      const next = `${safePath}[${indexMatch[1]}]`;
      if (next.length > MAX_DIAGNOSTIC_PATH_LENGTH) return "$";
      safePath = next;
      cursor += indexMatch[0].length;
      continue;
    }
    return safePath;
  }
  return safePath;
}

export function sanitizeValidationDiagnostics(
  issues: readonly unknown[],
): SafeValidationDiagnostic[] {
  const result: SafeValidationDiagnostic[] = [];
  const seen = new Set<string>();

  for (const issue of issues) {
    if (!issue || typeof issue !== "object") continue;
    const value = issue as Record<string, unknown>;
    if (
      typeof value.code !== "string"
      || !SAFE_VALIDATION_CODE_PATTERN.test(value.code)
    ) {
      continue;
    }
    const path = sanitizeValidationPath(value.path);
    const key = `${path}\u0000${value.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ path, code: value.code });
    if (result.length === MAX_DIAGNOSTIC_ISSUES) break;
  }
  return result;
}

export function sanitizeAIProviderDiagnostic(
  value: unknown,
): AIProviderDiagnostic | undefined {
  if (!value || typeof value !== "object") return undefined;
  const diagnostic = value as Record<string, unknown>;
  if (
    typeof diagnostic.stage !== "string"
    || !AI_PROVIDER_DIAGNOSTIC_STAGE_VALUES.includes(
      diagnostic.stage as AIProviderDiagnosticStage,
    )
  ) {
    return undefined;
  }
  return {
    stage: diagnostic.stage as AIProviderDiagnosticStage,
    issues: sanitizeValidationDiagnostics(
      Array.isArray(diagnostic.issues) ? diagnostic.issues : [],
    ),
  };
}

export function createAIProviderDiagnostic(
  stage: AIProviderDiagnosticStage,
  issues: readonly unknown[] = [],
): AIProviderDiagnostic {
  return { stage, issues: sanitizeValidationDiagnostics(issues) };
}

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  declare readonly cause?: unknown;
  declare readonly diagnostic?: AIProviderDiagnostic;

  constructor(
    code: AIProviderErrorCode,
    message: string,
    options: { cause?: unknown; diagnostic?: AIProviderDiagnostic } = {},
  ) {
    super(message);
    this.name = "AIProviderError";
    this.code = code;
    Object.defineProperty(this, "cause", {
      value: options.cause,
      configurable: true,
      enumerable: false,
      writable: false,
    });
    const diagnostic = sanitizeAIProviderDiagnostic(options.diagnostic);
    if (diagnostic) {
      Object.defineProperty(this, "diagnostic", {
        value: diagnostic,
        configurable: true,
        enumerable: false,
        writable: false,
      });
    }
  }
}

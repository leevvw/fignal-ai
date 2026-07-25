import {
  SUPPORTED_IMAGE_MIME_TYPE_VALUES,
  type AIAnalysisRequestDto,
  type AssetReference,
  type SupportedImageMimeType,
} from "../../contracts/ai-analysis-request.ts";
import type {
  AIObservationResponseDto,
} from "../../contracts/ai-observation-response.ts";
import {
  AssetResolutionError,
  type AssetResolver,
  type ResolvedImageAsset,
} from "../../assets/asset-resolver.ts";
import {
  orchestrateAIObservationResponse,
} from "../ai-observation-orchestrator.ts";
import {
  AIProviderError,
  createAIProviderDiagnostic,
  type AIProvider,
} from "../ai-provider.ts";
import {
  GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS,
  GEMINI_REFERENCE_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGES_TOTAL_MAX_BYTES,
  encodeBytesToBase64,
} from "./gemini-image-utils.ts";
import {
  buildGeminiModelObservationSchema,
} from "./gemini-model-observation-schema.ts";
import {
  GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
  GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION,
  serializeGeminiModelObservationContext,
} from "./gemini-model-observation-prompt.ts";
import {
  parseGeminiObservationResponse,
} from "./gemini-response-parser.ts";
import {
  GeminiTransportError,
  type GeminiContentPart,
  type GeminiTransport,
} from "./gemini-transport.ts";

export type GeminiModelObservationAIProviderOptions = {
  resolver: AssetResolver;
  transport: GeminiTransport;
  model: string;
  modelVersion?: string | null;
  knowledgeVersion?: string | null;
  clock?: () => string;
  timeoutMs?: number;
  userImageMaxBytes?: number;
  userImagesTotalMaxBytes?: number;
  referenceImageMaxBytes?: number;
  maxOutputTokens?: number;
};

function validateResolvedAsset(
  value: ResolvedImageAsset,
  options: {
    maxBytes: number;
    expectedMimeType?: SupportedImageMimeType;
  },
): ResolvedImageAsset {
  if (!value || !(value.bytes instanceof Uint8Array) || value.bytes.length === 0) {
    throw new AIProviderError(
      "internal_error",
      "Asset resolver returned invalid image bytes.",
    );
  }
  if (!SUPPORTED_IMAGE_MIME_TYPE_VALUES.includes(value.mimeType)) {
    throw new AIProviderError(
      "internal_error",
      "Asset resolver returned an unsupported image MIME type.",
    );
  }
  if (
    options.expectedMimeType
    && value.mimeType !== options.expectedMimeType
  ) {
    throw new AIProviderError(
      "internal_error",
      "Resolved image MIME type does not match the request.",
    );
  }
  if (value.bytes.length > options.maxBytes) {
    throw new AIProviderError(
      "internal_error",
      "Resolved image exceeds the Provider transmission limit.",
    );
  }
  return value;
}

function inlinePart(asset: ResolvedImageAsset): GeminiContentPart {
  return {
    inlineData: {
      mimeType: asset.mimeType,
      data: encodeBytesToBase64(asset.bytes),
    },
  };
}

export class GeminiModelObservationAIProvider implements AIProvider {
  private readonly resolver: AssetResolver;
  private readonly transport: GeminiTransport;
  private readonly model: string;
  private readonly modelVersion: string | null;
  private readonly knowledgeVersion: string | null;
  private readonly clock: () => string;
  private readonly timeoutMs: number;
  private readonly userImageMaxBytes: number;
  private readonly userImagesTotalMaxBytes: number;
  private readonly referenceImageMaxBytes: number;
  private readonly maxOutputTokens: number;

  constructor(options: GeminiModelObservationAIProviderOptions) {
    this.resolver = options.resolver;
    this.transport = options.transport;
    this.model = options.model.trim();
    this.modelVersion = options.modelVersion ?? null;
    this.knowledgeVersion = options.knowledgeVersion ?? null;
    this.clock = options.clock ?? (() => new Date().toISOString());
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.userImageMaxBytes =
      options.userImageMaxBytes ?? GEMINI_USER_IMAGE_MAX_BYTES;
    this.userImagesTotalMaxBytes =
      options.userImagesTotalMaxBytes ?? GEMINI_USER_IMAGES_TOTAL_MAX_BYTES;
    this.referenceImageMaxBytes =
      options.referenceImageMaxBytes ?? GEMINI_REFERENCE_IMAGE_MAX_BYTES;
    this.maxOutputTokens =
      options.maxOutputTokens ?? GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS;
  }

  private async resolve(
    asset: AssetReference,
    options: {
      maxBytes: number;
      expectedMimeType?: SupportedImageMimeType;
    },
  ): Promise<ResolvedImageAsset> {
    return validateResolvedAsset(await this.resolver.resolve(asset), options);
  }

  private async buildUserContent(
    request: AIAnalysisRequestDto,
  ): Promise<GeminiContentPart[]> {
    const parts: GeminiContentPart[] = [{
      text: serializeGeminiModelObservationContext(request),
    }];
    let totalUserBytes = 0;

    for (const image of request.images) {
      const resolved = await this.resolve(image.asset, {
        maxBytes: this.userImageMaxBytes,
        expectedMimeType: image.mimeType,
      });
      totalUserBytes += resolved.bytes.length;
      if (totalUserBytes > this.userImagesTotalMaxBytes) {
        throw new AIProviderError(
          "internal_error",
          "User images exceed the Provider transmission budget.",
        );
      }
      parts.push({
        text: `[USER_IMAGE]\nimageId=${image.imageId}\nevidenceKey=${image.evidenceKey}`,
      });
      parts.push(inlinePart(resolved));
    }

    for (const reference of request.references.officialProductReferences) {
      if (reference.asset === null) continue;
      const resolved = await this.resolve(reference.asset, {
        maxBytes: this.referenceImageMaxBytes,
      });
      parts.push({
        text: `[OFFICIAL_REFERENCE_IMAGE]\nreferenceId=${reference.referenceId}\nimageRole=${reference.imageRole}`,
      });
      parts.push(inlinePart(resolved));
    }

    for (const reviewedCase of request.references.reviewedCases) {
      for (const asset of reviewedCase.assets) {
        const resolved = await this.resolve(asset.asset, {
          maxBytes: this.referenceImageMaxBytes,
        });
        parts.push({
          text: `[REVIEWED_CASE_IMAGE]\ncaseId=${reviewedCase.caseId}\nassetId=${asset.assetId}\nimageRole=${asset.imageRole}`,
        });
        parts.push(inlinePart(resolved));
      }
    }

    return parts;
  }

  async analyze(
    request: AIAnalysisRequestDto,
  ): Promise<AIObservationResponseDto> {
    if (!this.model) {
      throw new AIProviderError(
        "not_configured",
        "Gemini model is not configured.",
      );
    }

    try {
      const userContent = await this.buildUserContent(request);
      const transportResponse = await this.transport.generate({
        model: this.model,
        systemInstruction: GEMINI_MODEL_OBSERVATION_SYSTEM_INSTRUCTION,
        userContent,
        generationConfig: {
          maxOutputTokens: this.maxOutputTokens,
          temperature: 0.1,
          responseMimeType: "application/json",
          responseJsonSchema: buildGeminiModelObservationSchema(request),
        },
        timeoutMs: this.timeoutMs,
      });
      const rawPayload = parseGeminiObservationResponse(transportResponse);
      const modelExecution = {
        provider: "google",
        modelName: this.model,
        modelVersion: this.modelVersion,
        promptVersion: GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
        knowledgeVersion: this.knowledgeVersion,
        completedAt: this.clock(),
      };
      const { response } = orchestrateAIObservationResponse(
        rawPayload,
        request,
        modelExecution,
      );
      return response;
    } catch (error) {
      if (error instanceof AIProviderError) throw error;
      if (error instanceof AssetResolutionError) {
        throw new AIProviderError(
          "unavailable",
          "An image asset could not be resolved.",
          { cause: error },
        );
      }
      if (error instanceof GeminiTransportError) {
        const mapping = {
          not_configured: {
            code: "not_configured",
            message: "Gemini transport is not configured.",
          },
          authentication_failed: {
            code: "authentication_failed",
            message: "Gemini authentication failed.",
          },
          rate_limited: {
            code: "rate_limited",
            message: "Gemini rate limit was reached.",
          },
          invalid_request: {
            code: "internal_error",
            message: "Gemini request configuration is invalid.",
          },
          timeout: {
            code: "timeout",
            message: "Gemini request timed out.",
          },
          unavailable: {
            code: "unavailable",
            message: "Gemini transport is unavailable.",
          },
          invalid_response: {
            code: "invalid_response",
            message: "Gemini returned an invalid transport response.",
          },
        } as const;
        const mapped = mapping[error.code];
        throw new AIProviderError(mapped.code, mapped.message, {
          cause: error,
          diagnostic: error.code === "invalid_request"
            ? createAIProviderDiagnostic("request_submission", [{
              path: "$",
              code: "upstream_request_rejected",
            }])
            : error.code === "invalid_response"
              ? createAIProviderDiagnostic("response_parsing")
              : undefined,
        });
      }
      throw new AIProviderError(
        "internal_error",
        "Gemini Provider failed internally.",
        { cause: error },
      );
    }
  }
}

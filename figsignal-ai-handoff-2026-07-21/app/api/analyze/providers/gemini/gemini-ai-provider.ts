import {
  SUPPORTED_IMAGE_MIME_TYPE_VALUES,
  type AIAnalysisRequestDto,
  type AssetReference,
  type SupportedImageMimeType,
} from "../../contracts/ai-analysis-request.ts";
import { validateAIObservationResponse } from "../../contracts/ai-observation-response-validator.ts";
import type { AIObservationResponseDto } from "../../contracts/ai-observation-response.ts";
import {
  AssetResolutionError,
  type AssetResolver,
  type ResolvedImageAsset,
} from "../../assets/asset-resolver.ts";
import {
  AIProviderError,
  createAIProviderDiagnostic,
  type AIProvider,
} from "../ai-provider.ts";
import { validateAIObservationPayload } from "../ai-observation-payload-validator.ts";
import { buildGeminiObservationSchema } from "./gemini-observation-schema.ts";
import {
  buildGeminiObservationContext,
  GEMINI_OBSERVATION_SYSTEM_INSTRUCTION,
} from "./gemini-prompt.ts";
import { parseGeminiObservationResponse } from "./gemini-response-parser.ts";
import {
  GeminiTransportError,
  type GeminiContentPart,
  type GeminiTransport,
} from "./gemini-transport.ts";
import {
  GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS,
  GEMINI_REFERENCE_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGES_TOTAL_MAX_BYTES,
  encodeBytesToBase64,
} from "./gemini-image-utils.ts";

export {
  GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS,
  GEMINI_REFERENCE_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGE_MAX_BYTES,
  GEMINI_USER_IMAGES_TOTAL_MAX_BYTES,
  encodeBytesToBase64,
} from "./gemini-image-utils.ts";

function validateResolvedAsset(
  value: ResolvedImageAsset,
  options: {
    maxBytes: number;
    expectedMimeType?: SupportedImageMimeType;
  },
): ResolvedImageAsset {
  if (!value || !(value.bytes instanceof Uint8Array) || value.bytes.length === 0) {
    throw new AIProviderError("internal_error", "Asset resolver returned invalid image bytes.");
  }
  if (!SUPPORTED_IMAGE_MIME_TYPE_VALUES.includes(value.mimeType)) {
    throw new AIProviderError("internal_error", "Asset resolver returned an unsupported image MIME type.");
  }
  if (options.expectedMimeType && value.mimeType !== options.expectedMimeType) {
    throw new AIProviderError("internal_error", "Resolved image MIME type does not match the request.");
  }
  if (value.bytes.length > options.maxBytes) {
    throw new AIProviderError("internal_error", "Resolved image exceeds the Provider transmission limit.");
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

export type GeminiAIProviderOptions = {
  resolver: AssetResolver;
  transport: GeminiTransport;
  model: string;
  modelVersion?: string | null;
  promptVersion?: string | null;
  knowledgeVersion?: string | null;
  clock?: () => string;
  timeoutMs?: number;
};

export class GeminiAIProvider implements AIProvider {
  private readonly resolver: AssetResolver;
  private readonly transport: GeminiTransport;
  private readonly model: string;
  private readonly modelVersion: string | null;
  private readonly promptVersion: string | null;
  private readonly knowledgeVersion: string | null;
  private readonly clock: () => string;
  private readonly timeoutMs: number;

  constructor(options: GeminiAIProviderOptions) {
    this.resolver = options.resolver;
    this.transport = options.transport;
    this.model = options.model.trim();
    this.modelVersion = options.modelVersion ?? null;
    this.promptVersion = options.promptVersion ?? null;
    this.knowledgeVersion = options.knowledgeVersion ?? null;
    this.clock = options.clock ?? (() => new Date().toISOString());
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async resolve(
    asset: AssetReference,
    options: { maxBytes: number; expectedMimeType?: SupportedImageMimeType },
  ): Promise<ResolvedImageAsset> {
    return validateResolvedAsset(await this.resolver.resolve(asset), options);
  }

  private async buildUserContent(request: AIAnalysisRequestDto): Promise<GeminiContentPart[]> {
    const parts: GeminiContentPart[] = [{ text: buildGeminiObservationContext(request) }];
    let totalUserBytes = 0;

    for (const image of request.images) {
      const resolved = await this.resolve(image.asset, {
        maxBytes: GEMINI_USER_IMAGE_MAX_BYTES,
        expectedMimeType: image.mimeType,
      });
      totalUserBytes += resolved.bytes.length;
      if (totalUserBytes > GEMINI_USER_IMAGES_TOTAL_MAX_BYTES) {
        throw new AIProviderError("internal_error", "User images exceed the Provider transmission budget.");
      }
      parts.push({
        text: `[USER_IMAGE]\nimageId=${image.imageId}\nevidenceKey=${image.evidenceKey}`,
      });
      parts.push(inlinePart(resolved));
    }

    for (const reference of request.references.officialProductReferences) {
      if (reference.asset === null) continue;
      const resolved = await this.resolve(reference.asset, {
        maxBytes: GEMINI_REFERENCE_IMAGE_MAX_BYTES,
      });
      parts.push({
        text: `[OFFICIAL_REFERENCE_IMAGE]\nreferenceId=${reference.referenceId}\nimageRole=${reference.imageRole}`,
      });
      parts.push(inlinePart(resolved));
    }

    for (const reviewedCase of request.references.reviewedCases) {
      for (const asset of reviewedCase.assets) {
        const resolved = await this.resolve(asset.asset, {
          maxBytes: GEMINI_REFERENCE_IMAGE_MAX_BYTES,
        });
        parts.push({
          text: `[REVIEWED_CASE_IMAGE]\ncaseId=${reviewedCase.caseId}\nassetId=${asset.assetId}\nimageRole=${asset.imageRole}\nobjectRole=${asset.objectRole}`,
        });
        parts.push(inlinePart(resolved));
      }
    }

    return parts;
  }

  async analyze(request: AIAnalysisRequestDto): Promise<AIObservationResponseDto> {
    if (!this.model) {
      throw new AIProviderError("not_configured", "Gemini model is not configured.");
    }

    try {
      const userContent = await this.buildUserContent(request);
      const rawResponse = await this.transport.generate({
        model: this.model,
        systemInstruction: GEMINI_OBSERVATION_SYSTEM_INSTRUCTION,
        userContent,
        generationConfig: {
          maxOutputTokens: GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS,
          temperature: 0.1,
          responseMimeType: "application/json",
          responseJsonSchema: buildGeminiObservationSchema(request),
        },
        timeoutMs: this.timeoutMs,
      });

      const rawPayload = parseGeminiObservationResponse(rawResponse);
      const payloadResult = validateAIObservationPayload(rawPayload, request);
      if (!payloadResult.success) {
        throw new AIProviderError(
          "invalid_response",
          "Provider returned an invalid observation payload.",
          {
            cause: payloadResult.issues,
            diagnostic: createAIProviderDiagnostic(
              "payload_validation",
              payloadResult.issues,
            ),
          },
        );
      }

      const response: AIObservationResponseDto = {
        analysisId: request.analysisId,
        observations: payloadResult.data.observations,
        referenceMatches: payloadResult.data.referenceMatches,
        modelExecution: {
          provider: "google",
          modelName: this.model,
          modelVersion: this.modelVersion,
          promptVersion: this.promptVersion,
          knowledgeVersion: this.knowledgeVersion,
          completedAt: this.clock(),
        },
        contractVersion: request.contractVersion,
      };

      const responseResult = validateAIObservationResponse(response, request);
      if (!responseResult.success) {
        throw new AIProviderError(
          "invalid_response",
          "Provider response failed final contract validation.",
          {
            cause: responseResult.issues,
            diagnostic: createAIProviderDiagnostic(
              "response_validation",
              responseResult.issues,
            ),
          },
        );
      }
      return responseResult.data;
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
        throw new AIProviderError(
          mapped.code,
          mapped.message,
          {
            cause: error,
            diagnostic: error.code === "invalid_response"
              ? createAIProviderDiagnostic("response_parsing")
              : undefined,
          },
        );
      }
      throw new AIProviderError(
        "internal_error",
        "Gemini Provider failed internally.",
        { cause: error },
      );
    }
  }
}

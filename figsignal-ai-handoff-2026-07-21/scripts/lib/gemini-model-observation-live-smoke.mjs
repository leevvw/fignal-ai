import {
  validateAIAnalysisRequest,
} from "../../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import {
  validateAIObservationResponse,
} from "../../app/api/analyze/contracts/ai-observation-response-validator.ts";
import {
  AI_PROVIDER_ERROR_CODE_VALUES,
  sanitizeAIProviderDiagnostic,
} from "../../app/api/analyze/providers/ai-provider.ts";
import {
  GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
} from "../../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";

export const GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_SKIP_MESSAGE =
  "Gemini model observation live smoke skipped.";

export const GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID =
  "model-observation-live-smoke-image";

const SYNTHETIC_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

export function createSyntheticPngBytes() {
  return Uint8Array.from(
    atob(SYNTHETIC_PNG_BASE64),
    (character) => character.charCodeAt(0),
  );
}

export function createGeminiModelObservationSmokeRequest(
  timestamp = Date.now(),
) {
  const requestedAt = new Date(timestamp).toISOString();
  const result = validateAIAnalysisRequest({
    analysisId: `gemini-model-observation-live-smoke-${timestamp}`,
    specimenId: null,
    product: {
      productId: "synthetic-smoke-product",
      nendoroidNumber: "test-001",
      name: "Synthetic Figure Test Sample",
      localizedNames: {},
      characterName: "Synthetic Test Character",
      seriesName: null,
      manufacturer: "Synthetic Test Manufacturer",
      edition: null,
      release: null,
      janCode: null,
      expectedAccessories: [],
    },
    images: [{
      imageId: "synthetic-box-front",
      evidenceKey: "boxFront",
      requirement: "required",
      mimeType: "image/png",
      asset: {
        type: "internalReference",
        referenceId: GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID,
      },
    }],
    references: {
      officialProductReferences: [],
      reviewedCases: [],
    },
    contractVersion: "model-observation-live-smoke-contract-1",
    policyVersion: "model-observation-live-smoke-policy-1",
    requestedAt,
  });
  if (!result.success) {
    throw new Error("Synthetic smoke request configuration is invalid.");
  }
  return result.data;
}

export function createGeminiModelObservationSmokeResolver(
  bytes = createSyntheticPngBytes(),
) {
  return {
    async resolve(asset) {
      if (
        asset?.type !== "internalReference"
        || asset.referenceId !== GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_ASSET_ID
      ) {
        throw new Error("Synthetic smoke asset is unavailable.");
      }
      return { mimeType: "image/png", bytes: new Uint8Array(bytes) };
    },
  };
}

async function createDefaultProvider({ apiKey, model, resolver }) {
  const [
    { FetchGeminiTransport },
    { GeminiModelObservationAIProvider },
  ] = await Promise.all([
    import(
      "../../app/api/analyze/providers/gemini/fetch-gemini-transport.ts"
    ),
    import(
      "../../app/api/analyze/providers/gemini/gemini-model-observation-ai-provider.ts"
    ),
  ]);
  return new GeminiModelObservationAIProvider({
    resolver,
    transport: new FetchGeminiTransport({ apiKey }),
    model,
    modelVersion: null,
    knowledgeVersion: "model-observation-live-smoke-knowledge-1",
    timeoutMs: 60_000,
  });
}

function safeFailure(error) {
  const diagnostic = sanitizeAIProviderDiagnostic(
    error && typeof error === "object" && "diagnostic" in error
      ? error.diagnostic
      : undefined,
  );
  const candidateCode = error && typeof error === "object" && "code" in error
    ? String(error.code)
    : "unknown";
  return {
    error: error instanceof Error ? error.name : "UnknownError",
    code: AI_PROVIDER_ERROR_CODE_VALUES.includes(candidateCode)
      ? candidateCode
      : "unknown",
    ...(diagnostic ? { diagnostic } : {}),
  };
}

function configurationFailure(writeError) {
  const output = {
    error: "ConfigurationError",
    code: "not_configured",
  };
  writeError(JSON.stringify(output));
  return { status: "failed", exitCode: 1, output };
}

export async function runGeminiModelObservationLiveSmoke({
  env = process.env,
  createProvider = createDefaultProvider,
  writeOutput = (value) => console.log(value),
  writeError = (value) => console.error(value),
  timestamp = Date.now(),
} = {}) {
  if (env.RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE !== "true") {
    writeOutput(GEMINI_MODEL_OBSERVATION_LIVE_SMOKE_SKIP_MESSAGE);
    return { status: "skipped", exitCode: 0 };
  }

  const apiKey = typeof env.GEMINI_API_KEY === "string"
    ? env.GEMINI_API_KEY.trim()
    : "";
  const model = typeof env.GEMINI_MODEL === "string"
    ? env.GEMINI_MODEL.trim()
    : "";
  if (!apiKey || !model) return configurationFailure(writeError);

  try {
    const request = createGeminiModelObservationSmokeRequest(timestamp);
    const resolver = createGeminiModelObservationSmokeResolver();
    const provider = await createProvider({ apiKey, model, resolver, request });
    const response = await provider.analyze(request);
    const validationResult = validateAIObservationResponse(response, request);
    if (!validationResult.success) {
      const error = new Error("Smoke response validation failed.");
      error.name = "ValidationError";
      error.code = "invalid_response";
      throw error;
    }
    const normalized = validationResult.data;
    if (
      normalized.observations.length !== 1
      || normalized.observations[0].imageId !== request.images[0].imageId
      || normalized.observations[0].evidenceKey !== "boxFront"
      || normalized.modelExecution.provider !== "google"
      || normalized.modelExecution.modelName !== model
      || normalized.modelExecution.promptVersion
        !== GEMINI_MODEL_OBSERVATION_PROMPT_VERSION
      || normalized.contractVersion !== request.contractVersion
      || "rawPayload" in normalized
      || "recoverableIssues" in normalized
    ) {
      const error = new Error("Smoke response invariant failed.");
      error.name = "ValidationError";
      error.code = "invalid_response";
      throw error;
    }

    const output = {
      analysisId: normalized.analysisId,
      observationCount: normalized.observations.length,
      provider: normalized.modelExecution.provider,
      modelName: normalized.modelExecution.modelName,
      promptVersion: normalized.modelExecution.promptVersion,
      contractVersion: normalized.contractVersion,
    };
    writeOutput(JSON.stringify(output));
    return { status: "success", exitCode: 0, output };
  } catch (error) {
    const output = safeFailure(error);
    writeError(JSON.stringify(output));
    return { status: "failed", exitCode: 1, output };
  }
}

import { constants as fsConstants } from "node:fs";
import { access, lstat, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { getImageRequirement, isEvidenceKey } from "../../app/api/analyze/contracts/common.ts";
import { SUPPORTED_IMAGE_MIME_TYPE_VALUES } from "../../app/api/analyze/contracts/ai-analysis-request.ts";
import { validateAIAnalysisRequest } from "../../app/api/analyze/contracts/ai-analysis-request-validator.ts";
import { validateAIObservationResponse } from "../../app/api/analyze/contracts/ai-observation-response-validator.ts";
import { AssetResolutionError } from "../../app/api/analyze/assets/asset-resolver.ts";
import {
  AIProviderError,
  sanitizeAIProviderDiagnostic,
} from "../../app/api/analyze/providers/ai-provider.ts";
import { GeminiAIProvider } from "../../app/api/analyze/providers/gemini/gemini-ai-provider.ts";
import { GeminiModelObservationAIProvider } from "../../app/api/analyze/providers/gemini/gemini-model-observation-ai-provider.ts";
import { FetchGeminiTransport } from "../../app/api/analyze/providers/gemini/fetch-gemini-transport.ts";
import { GEMINI_MODEL_OBSERVATION_PROMPT_VERSION } from "../../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";
import { GEMINI_OBSERVATION_PROMPT_VERSION } from "../../app/api/analyze/providers/gemini/gemini-prompt.ts";

export const PHOTO_EVALUATION_CONTRACT_VERSION = "photo-evaluation-contract-draft-1";
export const PHOTO_EVALUATION_POLICY_VERSION = "photo-evaluation-policy-draft-1";
export const EVALUATION_ASSET_REFERENCE_PREFIX = "evaluation-local-asset:";
export const PHOTO_EVALUATION_PIPELINE_VALUES = Object.freeze([
  "legacy",
  "raw-v1",
]);

export function formatPhotoEvaluationHelp() {
  return [
    "Usage: node scripts/evaluate-gemini-photos.mjs --manifest <absolute-path> --output <absolute-path> [options]",
    `  --pipeline <${PHOTO_EVALUATION_PIPELINE_VALUES.join("|")}>  Evaluation pipeline (default: legacy)`,
    "  --dry-run                         Validate without Provider or file output",
    "  --overwrite                       Replace an existing safe output file",
  ].join("\n");
}

const TOP_LEVEL_KEYS = ["evaluationId", "product", "images", "officialProductReferences", "reviewedCases"];
const IMAGE_KEYS = ["imageId", "evidenceKey", "mimeType", "filePath"];
const OFFICIAL_REFERENCE_KEYS = ["referenceId", "sourceType", "sourceUrl", "imageRole", "edition", "filePath", "mimeType", "observations"];
const REVIEWED_CASE_KEYS = ["caseId", "productId", "edition", "evidenceStrength", "label", "observations", "assets"];
const REVIEWED_CASE_ASSET_KEYS = ["assetId", "imageRole", "objectRole", "filePath", "mimeType"];

export class PhotoEvaluationError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = "PhotoEvaluationError";
    this.code = code;
    Object.defineProperty(this, "cause", {
      value: options.cause,
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
}

class ManifestValidator {
  issues = [];

  issue(pathValue, code, message) {
    this.issues.push({ path: pathValue, code, message });
  }

  record(value, pathValue, keys) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      this.issue(pathValue, "invalid_type", "Expected an object.");
      return null;
    }
    const allowed = new Set(keys);
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) this.issue(`${pathValue}.${key}`, "unknown_field", "Unknown field.");
    }
    for (const key of keys) {
      if (!Object.hasOwn(value, key)) this.issue(`${pathValue}.${key}`, "required", "Required field is missing.");
    }
    return value;
  }

  string(value, pathValue) {
    if (typeof value !== "string" || value.trim().length === 0) {
      this.issue(pathValue, "non_empty_string", "Expected a non-empty string.");
      return null;
    }
    return value.trim();
  }

  absolutePath(value, pathValue) {
    const normalized = this.string(value, pathValue);
    if (!normalized) return null;
    if (!path.isAbsolute(normalized)) {
      this.issue(pathValue, "absolute_path_required", "Expected an absolute file path.");
      return null;
    }
    return path.normalize(normalized);
  }

  mime(value, pathValue) {
    if (typeof value !== "string" || !SUPPORTED_IMAGE_MIME_TYPE_VALUES.includes(value)) {
      this.issue(pathValue, "invalid_mime_type", `Expected one of: ${SUPPORTED_IMAGE_MIME_TYPE_VALUES.join(", ")}.`);
      return null;
    }
    return value;
  }

  array(value, pathValue, minimum = 0) {
    if (!Array.isArray(value)) {
      this.issue(pathValue, "invalid_type", "Expected an array.");
      return null;
    }
    if (value.length < minimum) this.issue(pathValue, "min_items", `Expected at least ${minimum} item(s).`);
    return value;
  }

  unique(items, pathForIndex, code = "duplicate") {
    const first = new Map();
    for (const { value, index } of items) {
      if (first.has(value)) this.issue(pathForIndex(index), code, `Duplicate value also used at index ${first.get(value)}.`);
      else first.set(value, index);
    }
  }
}

function internalReference(kind, id) {
  return `${EVALUATION_ASSET_REFERENCE_PREFIX}${kind}:${encodeURIComponent(id)}`;
}

function remapRequestIssue(issue) {
  return {
    ...issue,
    path: issue.path
      .replace(/^\$\.references\.officialProductReferences/, "$.officialProductReferences")
      .replace(/^\$\.references\.reviewedCases/, "$.reviewedCases"),
  };
}

export function validatePhotoEvaluationManifest(value, options = {}) {
  const validator = new ManifestValidator();
  const record = validator.record(value, "$", TOP_LEVEL_KEYS);
  if (!record) return { success: false, issues: validator.issues };

  const evaluationId = validator.string(record.evaluationId, "$.evaluationId");
  const imageValues = validator.array(record.images, "$.images", 1);
  const assetEntries = new Map();
  const sensitiveValues = new Set();
  const images = imageValues?.map((item, index) => {
    const itemPath = `$.images[${index}]`;
    const image = validator.record(item, itemPath, IMAGE_KEYS);
    if (!image) return null;
    const imageId = validator.string(image.imageId, `${itemPath}.imageId`);
    let evidenceKey = null;
    if (isEvidenceKey(image.evidenceKey)) evidenceKey = image.evidenceKey;
    else validator.issue(`${itemPath}.evidenceKey`, "invalid_evidence_key", "Unknown evidence key.");
    if (evidenceKey === "purchaseProof") {
      validator.issue(
        `${itemPath}.evidenceKey`,
        "purchase_proof_not_allowed",
        "Purchase proof evaluation requires a privacy-redaction pipeline.",
      );
    }
    const mimeType = validator.mime(image.mimeType, `${itemPath}.mimeType`);
    const filePath = validator.absolutePath(image.filePath, `${itemPath}.filePath`);
    if (!imageId || !evidenceKey || !mimeType || !filePath) return null;
    const referenceId = internalReference("user", imageId);
    assetEntries.set(referenceId, { filePath, mimeType });
    sensitiveValues.add(filePath);
    sensitiveValues.add(referenceId);
    return {
      imageId,
      evidenceKey,
      requirement: getImageRequirement(evidenceKey),
      mimeType,
      asset: { type: "internalReference", referenceId },
    };
  }) ?? null;
  if (images) {
    validator.unique(
      images.flatMap((item, index) => item ? [{ value: item.imageId, index }] : []),
      (index) => `$.images[${index}].imageId`,
    );
    validator.unique(
      images.flatMap((item, index) => item ? [{ value: item.evidenceKey, index }] : []),
      (index) => `$.images[${index}].evidenceKey`,
      "duplicate_evidence_key",
    );
  }

  const officialValues = validator.array(record.officialProductReferences, "$.officialProductReferences");
  const officialProductReferences = officialValues?.map((item, index) => {
    const itemPath = `$.officialProductReferences[${index}]`;
    const reference = validator.record(item, itemPath, OFFICIAL_REFERENCE_KEYS);
    if (!reference) return null;
    const referenceId = validator.string(reference.referenceId, `${itemPath}.referenceId`);
    const hasNoAsset = reference.filePath === null && reference.mimeType === null;
    let asset = null;
    if (!hasNoAsset) {
      if (reference.filePath === null || reference.mimeType === null) {
        validator.issue(`${itemPath}.filePath`, "asset_pair_required", "filePath and mimeType must both be null or both be provided.");
      } else {
        const filePath = validator.absolutePath(reference.filePath, `${itemPath}.filePath`);
        const mimeType = validator.mime(reference.mimeType, `${itemPath}.mimeType`);
        if (referenceId && filePath && mimeType) {
          const assetReferenceId = internalReference("official", referenceId);
          assetEntries.set(assetReferenceId, { filePath, mimeType });
          sensitiveValues.add(filePath);
          sensitiveValues.add(assetReferenceId);
          asset = { type: "internalReference", referenceId: assetReferenceId };
        }
      }
    }
    if (!referenceId) return null;
    return {
      referenceId,
      sourceType: reference.sourceType,
      sourceUrl: reference.sourceUrl,
      imageRole: reference.imageRole,
      edition: reference.edition,
      asset,
      observations: reference.observations,
    };
  }) ?? null;

  const caseValues = validator.array(record.reviewedCases, "$.reviewedCases");
  const reviewedCases = caseValues?.map((item, caseIndex) => {
    const casePath = `$.reviewedCases[${caseIndex}]`;
    const reviewedCase = validator.record(item, casePath, REVIEWED_CASE_KEYS);
    if (!reviewedCase) return null;
    const caseId = validator.string(reviewedCase.caseId, `${casePath}.caseId`);
    const assetValues = validator.array(reviewedCase.assets, `${casePath}.assets`);
    const assets = assetValues?.map((itemAsset, assetIndex) => {
      const assetPath = `${casePath}.assets[${assetIndex}]`;
      const caseAsset = validator.record(itemAsset, assetPath, REVIEWED_CASE_ASSET_KEYS);
      if (!caseAsset) return null;
      const assetId = validator.string(caseAsset.assetId, `${assetPath}.assetId`);
      const filePath = validator.absolutePath(caseAsset.filePath, `${assetPath}.filePath`);
      const mimeType = validator.mime(caseAsset.mimeType, `${assetPath}.mimeType`);
      if (!caseId || !assetId || !filePath || !mimeType) return null;
      const referenceId = internalReference("case", `${caseId}:${assetId}`);
      assetEntries.set(referenceId, { filePath, mimeType });
      sensitiveValues.add(filePath);
      sensitiveValues.add(referenceId);
      return {
        assetId,
        imageRole: caseAsset.imageRole,
        objectRole: caseAsset.objectRole,
        asset: { type: "internalReference", referenceId },
      };
    }) ?? null;
    if (!caseId || !assets || assets.some((asset) => asset === null)) return null;
    return {
      caseId,
      productId: reviewedCase.productId,
      edition: reviewedCase.edition,
      evidenceStrength: reviewedCase.evidenceStrength,
      label: reviewedCase.label,
      observations: reviewedCase.observations,
      assets,
    };
  }) ?? null;

  if (validator.issues.length > 0 || !evaluationId || !images || images.length === 0
    || images.some((image) => image === null) || !officialProductReferences
    || officialProductReferences.some((reference) => reference === null)
    || !reviewedCases || reviewedCases.some((reviewedCase) => reviewedCase === null)) {
    return { success: false, issues: validator.issues };
  }

  const requestCandidate = {
    analysisId: `photo-evaluation:${evaluationId}`,
    specimenId: null,
    product: record.product,
    images,
    references: { officialProductReferences, reviewedCases },
    contractVersion: PHOTO_EVALUATION_CONTRACT_VERSION,
    policyVersion: PHOTO_EVALUATION_POLICY_VERSION,
    requestedAt: (options.clock ?? (() => new Date().toISOString()))(),
  };
  const requestResult = validateAIAnalysisRequest(requestCandidate);
  if (!requestResult.success) {
    return { success: false, issues: requestResult.issues.map(remapRequestIssue) };
  }
  return {
    success: true,
    data: {
      evaluationId,
      request: requestResult.data,
      assetEntries,
      sensitiveValues: [...sensitiveValues],
    },
  };
}

function signatureMatches(bytes, mimeType) {
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value);
  if (mimeType === "image/webp") {
    return bytes.length >= 12
      && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
      && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  }
  return true;
}

export class LocalEvaluationAssetResolver {
  #entries;

  constructor(entries) {
    this.#entries = new Map(entries);
  }

  async resolve(asset) {
    const entry = this.#entries.get(asset.referenceId);
    if (!entry) throw new AssetResolutionError("not_found", "Evaluation asset was not found.");
    try {
      const fileStat = await stat(entry.filePath);
      if (!fileStat.isFile()) throw new AssetResolutionError("not_found", "Evaluation asset is not a regular file.");
      const bytes = new Uint8Array(await readFile(entry.filePath));
      if (bytes.length === 0) throw new AssetResolutionError("empty_asset", "Evaluation asset is empty.");
      if (!signatureMatches(bytes, entry.mimeType)) {
        throw new AssetResolutionError("unsupported_mime", "Evaluation asset signature does not match its MIME type.");
      }
      return { mimeType: entry.mimeType, bytes };
    } catch (error) {
      if (error instanceof AssetResolutionError) throw error;
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code === "ENOENT") throw new AssetResolutionError("not_found", "Evaluation asset was not found.", { cause: error });
      if (code === "EACCES" || code === "EPERM") throw new AssetResolutionError("access_denied", "Evaluation asset could not be read.", { cause: error });
      throw new AssetResolutionError("internal_error", "Evaluation asset could not be read.", { cause: error });
    }
  }
}

export async function validateEvaluationFiles(prepared) {
  const resolver = new LocalEvaluationAssetResolver(prepared.assetEntries);
  const assets = [
    ...prepared.request.images.map((image) => image.asset),
    ...prepared.request.references.officialProductReferences.flatMap((reference) => reference.asset ? [reference.asset] : []),
    ...prepared.request.references.reviewedCases.flatMap((reviewedCase) => reviewedCase.assets.map((asset) => asset.asset)),
  ];
  for (const asset of assets) await resolver.resolve(asset);
  return resolver;
}

export function parsePhotoEvaluationArgs(argv) {
  const result = {
    manifestPath: null,
    outputPath: null,
    pipeline: "legacy",
    help: false,
    dryRun: false,
    overwrite: false,
  };
  let pipelineProvided = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help") result.help = true;
    else if (argument === "--dry-run") result.dryRun = true;
    else if (argument === "--overwrite") result.overwrite = true;
    else if (argument === "--manifest" || argument === "--output" || argument === "--pipeline") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new PhotoEvaluationError("missing_argument", `${argument} requires a value.`);
      if (argument === "--pipeline") {
        if (pipelineProvided) {
          throw new PhotoEvaluationError("duplicate_argument", "--pipeline was provided more than once.");
        }
        if (!PHOTO_EVALUATION_PIPELINE_VALUES.includes(value)) {
          throw new PhotoEvaluationError(
            "invalid_pipeline",
            `Pipeline must be one of: ${PHOTO_EVALUATION_PIPELINE_VALUES.join(", ")}.`,
          );
        }
        result.pipeline = value;
        pipelineProvided = true;
      } else {
        const key = argument === "--manifest" ? "manifestPath" : "outputPath";
        if (result[key] !== null) throw new PhotoEvaluationError("duplicate_argument", `${argument} was provided more than once.`);
        result[key] = value;
      }
      index += 1;
    } else throw new PhotoEvaluationError("unknown_argument", "Unknown command-line argument.");
  }
  if (result.help) return result;
  if (!result.manifestPath || !result.outputPath) throw new PhotoEvaluationError("missing_argument", "--manifest and --output are required.");
  if (!path.isAbsolute(result.manifestPath) || !path.isAbsolute(result.outputPath)) {
    throw new PhotoEvaluationError("absolute_path_required", "Manifest and output paths must be absolute.");
  }
  result.manifestPath = path.normalize(result.manifestPath);
  result.outputPath = path.normalize(result.outputPath);
  if (result.manifestPath === result.outputPath) throw new PhotoEvaluationError("same_path", "Manifest and output paths must differ.");
  return result;
}

function containsForbiddenValue(value, forbiddenValues) {
  if (typeof value === "string") return forbiddenValues.some((forbidden) => forbidden && value.includes(forbidden));
  if (Array.isArray(value)) return value.some((item) => containsForbiddenValue(item, forbiddenValues));
  if (value && typeof value === "object") {
    return Object.entries(value).some(([key, child]) => containsForbiddenValue(key, forbiddenValues) || containsForbiddenValue(child, forbiddenValues));
  }
  return false;
}

export function buildPhotoEvaluationResult({
  prepared,
  response,
  pipeline = "legacy",
  model,
  startedAt,
  completedAt,
  durationMs,
  forbiddenValues = [],
}) {
  const result = {
    evaluation: {
      evaluationId: prepared.evaluationId,
      pipeline,
      model,
      modelName: response.modelExecution.modelName,
      promptVersion: response.modelExecution.promptVersion,
      contractVersion: response.contractVersion,
      startedAt,
      completedAt,
      durationMs,
      imageCount: prepared.request.images.length,
      observationCount: response.observations.length,
      evidenceKeys: prepared.request.images.map((image) => image.evidenceKey),
      officialReferenceCount: prepared.request.references.officialProductReferences.length,
      reviewedCaseCount: prepared.request.references.reviewedCases.length,
    },
    response,
  };
  const forbidden = [...prepared.sensitiveValues, EVALUATION_ASSET_REFERENCE_PREFIX, ...forbiddenValues];
  if (containsForbiddenValue(result, forbidden)) {
    throw new PhotoEvaluationError("unsafe_output", "Evaluation result contains local asset information.");
  }
  return result;
}

async function assertOutputDoesNotAliasManifest(manifestPath, outputPath) {
  let outputStat;
  try {
    outputStat = await lstat(outputPath);
  } catch (cause) {
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "ENOENT") return;
    throw new PhotoEvaluationError("output_target_check_failed", "Output target could not be inspected safely.", { cause });
  }
  if (outputStat.isSymbolicLink()) {
    throw new PhotoEvaluationError("unsafe_output_target", "Output must not be a symbolic link.");
  }
  try {
    const manifestStat = await stat(manifestPath);
    if (manifestStat.dev === outputStat.dev && manifestStat.ino === outputStat.ino) {
      throw new PhotoEvaluationError("same_file", "Manifest and output must not identify the same file.");
    }
  } catch (cause) {
    if (cause instanceof PhotoEvaluationError) throw cause;
    throw new PhotoEvaluationError("output_target_check_failed", "Output target could not be inspected safely.", { cause });
  }
}

async function writeResult(manifestPath, outputPath, result, overwrite) {
  const directory = path.dirname(outputPath);
  try {
    const directoryStat = await stat(directory);
    if (!directoryStat.isDirectory()) throw new Error("not-directory");
  } catch (cause) {
    throw new PhotoEvaluationError("output_directory_missing", "Output directory must already exist.", { cause });
  }
  await assertOutputDoesNotAliasManifest(manifestPath, outputPath);
  if (!overwrite) {
    try {
      await access(outputPath, fsConstants.F_OK);
      throw new PhotoEvaluationError("output_exists", "Output file already exists.");
    } catch (error) {
      if (error instanceof PhotoEvaluationError) throw error;
    }
  }
  try {
    await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: overwrite ? "w" : "wx" });
  } catch (cause) {
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "EEXIST") {
      throw new PhotoEvaluationError("output_exists", "Output file already exists.", { cause });
    }
    throw new PhotoEvaluationError("output_write_failed", "Evaluation result could not be written.", { cause });
  }
}

function safeErrorPayload(error) {
  if (error && typeof error === "object" && Array.isArray(error.issues)) {
    return { error: "ManifestValidationError", code: "invalid_manifest", issues: error.issues };
  }
  const diagnostic = error instanceof AIProviderError
    ? sanitizeAIProviderDiagnostic(error.diagnostic)
    : undefined;
  return {
    error: error instanceof Error ? error.name : "UnknownError",
    code: error && typeof error === "object" && "code" in error ? String(error.code) : "unknown",
    ...(diagnostic ? { diagnostic } : {}),
  };
}

export async function runPhotoEvaluationCli(options) {
  const stdout = options.stdout ?? ((value) => console.log(value));
  const stderr = options.stderr ?? ((value) => console.error(value));
  const clock = options.clock ?? (() => new Date().toISOString());
  const nowMs = options.nowMs ?? (() => Date.now());
  try {
    const args = parsePhotoEvaluationArgs(options.argv);
    if (args.help) {
      stdout(formatPhotoEvaluationHelp());
      return 0;
    }
    let manifest;
    try {
      manifest = JSON.parse(await readFile(args.manifestPath, "utf8"));
    } catch (cause) {
      throw new PhotoEvaluationError("manifest_read_failed", "Evaluation manifest could not be read.", { cause });
    }
    await assertOutputDoesNotAliasManifest(args.manifestPath, args.outputPath);
    const preparedResult = validatePhotoEvaluationManifest(manifest, { clock });
    if (!preparedResult.success) throw { issues: preparedResult.issues };
    const prepared = preparedResult.data;
    const resolver = await validateEvaluationFiles(prepared);

    if (args.dryRun) {
      stdout(JSON.stringify({
        evaluationId: prepared.evaluationId,
        pipeline: args.pipeline,
        imageCount: prepared.request.images.length,
        dryRun: true,
      }));
      return 0;
    }
    if (options.env.RUN_GEMINI_PHOTO_EVAL !== "true") {
      throw new PhotoEvaluationError("not_enabled", "Gemini photo evaluation requires explicit opt-in.");
    }
    const apiKey = options.env.GEMINI_API_KEY?.trim() ?? "";
    const model = options.env.GEMINI_MODEL?.trim() ?? "";
    if (!apiKey || !model) throw new PhotoEvaluationError("not_configured", "Gemini API key and model are required.");

    const startedAt = clock();
    const startedMs = nowMs();
    const promptVersion = args.pipeline === "raw-v1"
      ? GEMINI_MODEL_OBSERVATION_PROMPT_VERSION
      : GEMINI_OBSERVATION_PROMPT_VERSION;
    const selectedProviderFactory = args.pipeline === "raw-v1"
      ? options.rawV1ProviderFactory
      : options.providerFactory;
    let provider;
    if (selectedProviderFactory) {
      provider = selectedProviderFactory({
        resolver,
        apiKey,
        model,
        pipeline: args.pipeline,
        promptVersion,
      });
    } else {
      const transport = options.transportFactory
        ? options.transportFactory({ apiKey, pipeline: args.pipeline })
        : new FetchGeminiTransport({ apiKey });
      provider = args.pipeline === "raw-v1"
        ? new GeminiModelObservationAIProvider({
          resolver,
          transport,
          model,
          knowledgeVersion: null,
          timeoutMs: 60_000,
        })
        : new GeminiAIProvider({
        resolver,
        transport,
        model,
        promptVersion,
        knowledgeVersion: null,
        timeoutMs: 60_000,
      });
    }
    const response = await provider.analyze(prepared.request);
    const validationResult = validateAIObservationResponse(response, prepared.request);
    if (!validationResult.success) {
      throw new PhotoEvaluationError("invalid_response", "Evaluation response failed final validation.");
    }
    const validatedResponse = validationResult.data;
    if (validatedResponse.modelExecution.promptVersion !== promptVersion) {
      throw new PhotoEvaluationError(
        "invalid_response",
        "Evaluation response used an unexpected prompt version.",
      );
    }
    const completedAt = clock();
    const durationMs = Math.max(0, nowMs() - startedMs);
    const result = buildPhotoEvaluationResult({
      prepared,
      response: validatedResponse,
      pipeline: args.pipeline,
      model,
      startedAt,
      completedAt,
      durationMs,
      forbiddenValues: [apiKey],
    });
    await writeResult(args.manifestPath, args.outputPath, result, args.overwrite);
    stdout(JSON.stringify({
      evaluationId: prepared.evaluationId,
      pipeline: args.pipeline,
      model,
      promptVersion: validatedResponse.modelExecution.promptVersion,
      contractVersion: validatedResponse.contractVersion,
      observationCount: validatedResponse.observations.length,
      durationMs,
      output: args.outputPath,
    }));
    return 0;
  } catch (error) {
    stderr(JSON.stringify(safeErrorPayload(error)));
    return 1;
  }
}

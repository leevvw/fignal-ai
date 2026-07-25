import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { link, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { validateAIObservationResponse } from "../app/api/analyze/contracts/ai-observation-response-validator.ts";
import { AssetResolutionError } from "../app/api/analyze/assets/asset-resolver.ts";
import {
  AIProviderError,
  createAIProviderDiagnostic,
} from "../app/api/analyze/providers/ai-provider.ts";
import { GEMINI_MODEL_OBSERVATION_PROMPT_VERSION } from "../app/api/analyze/providers/gemini/gemini-model-observation-prompt.ts";
import { GEMINI_OBSERVATION_PROMPT_VERSION } from "../app/api/analyze/providers/gemini/gemini-prompt.ts";
import {
  EVALUATION_ASSET_REFERENCE_PREFIX,
  LocalEvaluationAssetResolver,
  PHOTO_EVALUATION_CONTRACT_VERSION,
  PHOTO_EVALUATION_PIPELINE_VALUES,
  buildPhotoEvaluationResult,
  formatPhotoEvaluationHelp,
  parsePhotoEvaluationArgs,
  runPhotoEvaluationCli,
  validateEvaluationFiles,
  validatePhotoEvaluationManifest,
} from "./lib/gemini-photo-evaluation.mjs";

const FIXED_TIME = "2026-07-22T23:00:00.000Z";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xdb]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const execFileAsync = promisify(execFile);

function product() {
  return {
    productId: "product-1",
    nendoroidNumber: "1",
    name: "Evaluation Product",
    localizedNames: {},
    characterName: "Evaluation Character",
    seriesName: null,
    manufacturer: "Evaluation Manufacturer",
    edition: null,
    release: null,
    janCode: null,
    expectedAccessories: [],
  };
}

function manifest(filePath, overrides = {}) {
  return {
    evaluationId: "eval-1",
    product: product(),
    images: [{
      imageId: "image-front",
      evidenceKey: "boxFront",
      mimeType: "image/jpeg",
      filePath,
    }],
    officialProductReferences: [],
    reviewedCases: [],
    ...overrides,
  };
}

function prepare(value) {
  const result = validatePhotoEvaluationManifest(value, { clock: () => FIXED_TIME });
  assert.equal(result.success, true, JSON.stringify(result));
  return result.data;
}

function issue(result, pathValue, code) {
  assert.equal(result.success, false);
  assert.ok(result.issues.some((item) => item.path === pathValue && item.code === code), JSON.stringify(result));
}

function responseFor(
  request,
  completedAt = FIXED_TIME,
  promptVersion = GEMINI_OBSERVATION_PROMPT_VERSION,
) {
  return {
    analysisId: request.analysisId,
    observations: request.images.map((image) => ({
      imageId: image.imageId,
      evidenceKey: image.evidenceKey,
      status: "match",
      quality: { readable: true, issues: ["none"], recaptureNeeded: false },
      identityCheck: {
        status: "unclear",
        observedProductNumber: null,
        observedProductName: null,
        reason: "The evaluation fixture does not assert identity.",
      },
      textIntegrity: ["facePaint", "figureFull", "accessories"].includes(image.evidenceKey)
        ? "not_applicable"
        : "coherent",
      signals: [],
      narrative: {
        title: "Evaluation observation",
        visibleEvidence: "The requested view is available.",
        reason: "No clear risk signal is asserted by the fixture.",
        userAction: null,
      },
    })),
    referenceMatches: [],
    modelExecution: {
      provider: "google",
      modelName: "gemini-test-model",
      modelVersion: null,
      promptVersion,
      knowledgeVersion: null,
      completedAt,
    },
    contractVersion: request.contractVersion,
  };
}

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "gemini-photo-eval-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const jpegPath = path.join(directory, "image.jpg");
  await writeFile(jpegPath, JPEG);
  return { directory, jpegPath };
}

test("minimal manifest produces a validated DTO with opaque assets and deterministic metadata", async (t) => {
  const { jpegPath } = await fixture(t);
  const prepared = prepare(manifest(jpegPath));
  assert.equal(prepared.request.analysisId, "photo-evaluation:eval-1");
  assert.equal(prepared.request.requestedAt, FIXED_TIME);
  assert.equal(prepared.request.images[0].requirement, "required");
  assert.match(prepared.request.images[0].asset.referenceId, new RegExp(`^${EVALUATION_ASSET_REFERENCE_PREFIX}`));
  assert.equal(JSON.stringify(prepared.request).includes(jpegPath), false);
  assert.equal(Object.hasOwn(prepared.request.images[0], "filePath"), false);
  await validateEvaluationFiles(prepared);
});

test("manifest is strict and rejects bad roles, duplicate roles and duplicate image IDs at original indexes", async (t) => {
  const { jpegPath } = await fixture(t);
  issue(validatePhotoEvaluationManifest({ ...manifest(jpegPath), extra: true }), "$.extra", "unknown_field");

  const unknown = manifest(jpegPath);
  unknown.images[0].evidenceKey = "parts";
  issue(validatePhotoEvaluationManifest(unknown), "$.images[0].evidenceKey", "invalid_evidence_key");

  const duplicate = manifest(jpegPath);
  duplicate.images.push({ ...duplicate.images[0], filePath: `${jpegPath}-other` });
  issue(validatePhotoEvaluationManifest(duplicate), "$.images[1].imageId", "duplicate");
  issue(validatePhotoEvaluationManifest(duplicate), "$.images[1].evidenceKey", "duplicate_evidence_key");
});

test("manifest rejects relative paths and purchase proof without an override", () => {
  issue(validatePhotoEvaluationManifest(manifest("relative.jpg")), "$.images[0].filePath", "absolute_path_required");
  const purchaseProof = manifest("/tmp/test-only-purchase-proof.jpg");
  purchaseProof.images[0].evidenceKey = "purchaseProof";
  issue(validatePhotoEvaluationManifest(purchaseProof), "$.images[0].evidenceKey", "purchase_proof_not_allowed");
});

test("resolver rejects missing, directory, empty, and MIME-mismatched files without exposing paths", async (t) => {
  const { directory } = await fixture(t);
  const emptyPath = path.join(directory, "empty.jpg");
  const pngPath = path.join(directory, "wrong.jpg");
  await writeFile(emptyPath, new Uint8Array());
  await writeFile(pngPath, PNG);
  const cases = [
    [path.join(directory, "missing.jpg"), "not_found"],
    [directory, "not_found"],
    [emptyPath, "empty_asset"],
    [pngPath, "unsupported_mime"],
  ];
  for (const [filePath, code] of cases) {
    const resolver = new LocalEvaluationAssetResolver(new Map([["asset", { filePath, mimeType: "image/jpeg" }]]));
    await assert.rejects(
      resolver.resolve({ type: "internalReference", referenceId: "asset" }),
      (error) => error instanceof AssetResolutionError
        && error.code === code
        && !error.message.includes(filePath),
    );
  }
});

test("resolver checks JPEG, PNG, and WebP signatures", async (t) => {
  const { directory } = await fixture(t);
  for (const [name, mimeType, bytes] of [
    ["valid.jpg", "image/jpeg", JPEG],
    ["valid.png", "image/png", PNG],
    ["valid.webp", "image/webp", WEBP],
  ]) {
    const filePath = path.join(directory, name);
    await writeFile(filePath, bytes);
    const resolver = new LocalEvaluationAssetResolver(new Map([[name, { filePath, mimeType }]]));
    const resolved = await resolver.resolve({ type: "internalReference", referenceId: name });
    assert.equal(resolved.mimeType, mimeType);
    assert.deepEqual(resolved.bytes, bytes);
  }
});

test("official text and image references plus reviewed case assets transform to the existing DTO", async (t) => {
  const { jpegPath } = await fixture(t);
  const value = manifest(jpegPath, {
    officialProductReferences: [
      {
        referenceId: "official-text",
        sourceType: "manufacturer",
        sourceUrl: null,
        imageRole: "productOverview",
        edition: null,
        filePath: null,
        mimeType: null,
        observations: [],
      },
      {
        referenceId: "official-image",
        sourceType: "manufacturer",
        sourceUrl: "https://example.test/catalog",
        imageRole: "boxFront",
        edition: null,
        filePath: jpegPath,
        mimeType: "image/jpeg",
        observations: [],
      },
    ],
    reviewedCases: [{
      caseId: "case-1",
      productId: "product-1",
      edition: null,
      evidenceStrength: "official_confirmed",
      label: "counterfeit",
      observations: [],
      assets: [{
        assetId: "case-asset-1",
        imageRole: "facePaint",
        objectRole: "counterfeit",
        filePath: jpegPath,
        mimeType: "image/jpeg",
      }],
    }],
  });
  const prepared = prepare(value);
  assert.equal(prepared.request.references.officialProductReferences[0].asset, null);
  assert.match(prepared.request.references.officialProductReferences[1].asset.referenceId, /^evaluation-local-asset:/);
  assert.match(prepared.request.references.reviewedCases[0].assets[0].asset.referenceId, /^evaluation-local-asset:/);
  assert.equal(JSON.stringify(prepared.request).includes(jpegPath), false);
  await validateEvaluationFiles(prepared);
});

test("CLI pipeline parser defaults to legacy and accepts only registry values", () => {
  const base = ["--manifest", "/tmp/a", "--output", "/tmp/b"];
  assert.deepEqual(PHOTO_EVALUATION_PIPELINE_VALUES, ["legacy", "raw-v1"]);
  assert.equal(parsePhotoEvaluationArgs(base).pipeline, "legacy");
  assert.equal(parsePhotoEvaluationArgs([...base, "--pipeline", "legacy"]).pipeline, "legacy");
  assert.equal(parsePhotoEvaluationArgs([...base, "--pipeline", "raw-v1"]).pipeline, "raw-v1");
  assert.throws(() => parsePhotoEvaluationArgs([...base, "--pipeline"]), { code: "missing_argument" });
  assert.throws(() => parsePhotoEvaluationArgs([...base, "--pipeline", "RAW-V1"]), { code: "invalid_pipeline" });
  assert.throws(
    () => parsePhotoEvaluationArgs([...base, "--pipeline", "legacy", "--pipeline", "raw-v1"]),
    { code: "duplicate_argument" },
  );
  const help = formatPhotoEvaluationHelp();
  for (const pipeline of PHOTO_EVALUATION_PIPELINE_VALUES) {
    assert.match(help, new RegExp(`\\b${pipeline}\\b`));
  }
  assert.equal(parsePhotoEvaluationArgs(["--help"]).help, true);
});

test("CLI argument parser rejects unknown, missing, relative, and identical paths", () => {
  assert.throws(() => parsePhotoEvaluationArgs(["--unknown"]), { code: "unknown_argument" });
  assert.throws(() => parsePhotoEvaluationArgs(["--manifest", "/tmp/a"]), { code: "missing_argument" });
  assert.throws(() => parsePhotoEvaluationArgs(["--manifest", "relative", "--output", "/tmp/b"]), { code: "absolute_path_required" });
  assert.throws(() => parsePhotoEvaluationArgs(["--manifest", "/tmp/a", "--output", "/tmp/a"]), { code: "same_path" });
});

test("dry-run validates manifest and files without constructing a Provider or writing output", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  let providerCalls = 0;
  let rawV1ProviderCalls = 0;
  let transportCalls = 0;
  const output = [];
  const code = await runPhotoEvaluationCli({
    argv: ["--manifest", manifestPath, "--output", outputPath, "--dry-run"],
    env: {},
    clock: () => FIXED_TIME,
    providerFactory: () => {
      providerCalls += 1;
      throw new Error("Provider must not run during dry-run.");
    },
    rawV1ProviderFactory: () => {
      rawV1ProviderCalls += 1;
      throw new Error("Raw-v1 Provider must not run during dry-run.");
    },
    transportFactory: () => {
      transportCalls += 1;
      throw new Error("Transport must not run during dry-run.");
    },
    stdout: (value) => output.push(value),
    stderr: (value) => output.push(value),
  });
  assert.equal(code, 0);
  assert.equal(providerCalls, 0);
  assert.equal(rawV1ProviderCalls, 0);
  assert.equal(transportCalls, 0);
  assert.match(output[0], /"pipeline":"legacy"/);
  assert.match(output[0], /"dryRun":true/);
  await assert.rejects(readFile(outputPath), { code: "ENOENT" });
});

test("raw-v1 dry-run reports its pipeline without constructing Provider or transport", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  let constructionCalls = 0;
  const output = [];
  const code = await runPhotoEvaluationCli({
    argv: [
      "--manifest",
      manifestPath,
      "--output",
      outputPath,
      "--pipeline",
      "raw-v1",
      "--dry-run",
    ],
    env: {
      GEMINI_API_KEY: "must-not-be-used",
      GEMINI_MODEL: "must-not-be-used",
    },
    rawV1ProviderFactory: () => {
      constructionCalls += 1;
      throw new Error("Provider must not run during dry-run.");
    },
    transportFactory: () => {
      constructionCalls += 1;
      throw new Error("Transport must not run during dry-run.");
    },
    stdout: (value) => output.push(value),
    stderr: (value) => output.push(value),
  });
  assert.equal(code, 0);
  assert.equal(constructionCalls, 0);
  assert.deepEqual(JSON.parse(output[0]), {
    evaluationId: "eval-1",
    pipeline: "raw-v1",
    imageCount: 1,
    dryRun: true,
  });
  await assert.rejects(readFile(outputPath), { code: "ENOENT" });
});

test("CLI entry point performs an opt-in-free dry-run without network access", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [
      path.resolve("scripts/evaluate-gemini-photos.mjs"),
      "--manifest",
      manifestPath,
      "--output",
      outputPath,
      "--dry-run",
    ],
    { cwd: path.resolve("."), env: {} },
  );
  assert.match(stdout, /"dryRun":true/);
  assert.equal(stderr, "");
  await assert.rejects(readFile(outputPath), { code: "ENOENT" });
});

test("CLI saves normalized output and protects overwrite, symlink, and hard-link targets", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  const times = [1_000, 1_234];
  let capturedRequest;
  let capturedPromptVersion;
  let providerCalls = 0;
  const output = [];
  const run = ({ overwrite = false, target = outputPath } = {}) => runPhotoEvaluationCli({
    argv: ["--manifest", manifestPath, "--output", target, ...(overwrite ? ["--overwrite"] : [])],
    env: { RUN_GEMINI_PHOTO_EVAL: "true", GEMINI_API_KEY: "test-only-fake-key", GEMINI_MODEL: "gemini-test-model" },
    clock: () => FIXED_TIME,
    nowMs: () => times.shift() ?? 1_234,
    providerFactory: ({ promptVersion }) => {
      providerCalls += 1;
      capturedPromptVersion = promptVersion;
      return {
      async analyze(request) {
        capturedRequest = request;
        const response = responseFor(request);
        response.observations[0].narrative.title = "  Evaluation observation  ";
        assert.equal(validateAIObservationResponse(response, request).success, true);
        return response;
      },
    };
    },
    stdout: (value) => output.push(value),
    stderr: (value) => output.push(value),
  });
  assert.equal(await run(), 0);
  const resultText = await readFile(outputPath, "utf8");
  const result = JSON.parse(resultText);
  assert.equal(result.evaluation.durationMs, 234);
  assert.equal(result.evaluation.pipeline, "legacy");
  assert.equal(result.evaluation.modelName, "gemini-test-model");
  assert.equal(result.evaluation.promptVersion, GEMINI_OBSERVATION_PROMPT_VERSION);
  assert.equal(result.evaluation.contractVersion, PHOTO_EVALUATION_CONTRACT_VERSION);
  assert.equal(result.evaluation.imageCount, 1);
  assert.equal(result.evaluation.observationCount, 1);
  assert.equal(result.response.analysisId, capturedRequest.analysisId);
  assert.equal(result.response.observations[0].narrative.title, "Evaluation observation");
  assert.equal(capturedPromptVersion, GEMINI_OBSERVATION_PROMPT_VERSION);
  assert.equal(result.response.modelExecution.promptVersion, GEMINI_OBSERVATION_PROMPT_VERSION);
  assert.notEqual(result.response.modelExecution.promptVersion, "photo-evaluation-prompt-1");
  for (const forbidden of [jpegPath, EVALUATION_ASSET_REFERENCE_PREFIX, "test-only-fake-key", "inlineData", "rawResponse", "filePath"]) {
    assert.equal(resultText.includes(forbidden), false);
  }
  assert.match(output[0], /"observationCount":1/);

  assert.equal(await run(), 1);
  assert.match(output.at(-1), /"code":"output_exists"/);
  assert.equal(await run({ overwrite: true }), 0);
  assert.equal(JSON.parse(await readFile(outputPath, "utf8")).response.analysisId, capturedRequest.analysisId);

  const manifestBefore = await readFile(manifestPath, "utf8");
  const symlinkOutput = path.join(directory, "manifest-symlink.json");
  const hardLinkOutput = path.join(directory, "manifest-hard-link.json");
  await symlink(manifestPath, symlinkOutput);
  await link(manifestPath, hardLinkOutput);
  const providerCallsBeforeAliases = providerCalls;

  for (const [target, expectedCode] of [
    [symlinkOutput, "unsafe_output_target"],
    [hardLinkOutput, "same_file"],
  ]) {
    assert.equal(await run({ target }), 1);
    assert.match(output.at(-1), new RegExp(`"code":"${expectedCode}"`));
    assert.equal(await run({ target, overwrite: true }), 1);
    assert.match(output.at(-1), new RegExp(`"code":"${expectedCode}"`));
  }
  assert.equal(providerCalls, providerCallsBeforeAliases);
  assert.equal(await readFile(manifestPath, "utf8"), manifestBefore);
});

test("raw-v1 selects its Provider factory and stores Prompt-3 metadata and normalized response", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "raw-v1-result.json");
  const legacyBaselinePath = path.join(directory, "gemini-legacy-baseline.json");
  const baseline = "legacy baseline must remain unchanged";
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  await writeFile(legacyBaselinePath, baseline);
  let legacyProviderCalls = 0;
  let rawV1ProviderCalls = 0;
  let capturedPromptVersion;
  const output = [];

  const code = await runPhotoEvaluationCli({
    argv: [
      "--manifest",
      manifestPath,
      "--output",
      outputPath,
      "--pipeline",
      "raw-v1",
    ],
    env: {
      RUN_GEMINI_PHOTO_EVAL: "true",
      GEMINI_API_KEY: "test-only-fake-key",
      GEMINI_MODEL: "gemini-test-model",
    },
    clock: () => FIXED_TIME,
    nowMs: (() => {
      const values = [2_000, 2_125];
      return () => values.shift();
    })(),
    providerFactory: () => {
      legacyProviderCalls += 1;
      throw new Error("Legacy Provider must not be selected.");
    },
    rawV1ProviderFactory: ({ pipeline, promptVersion }) => {
      rawV1ProviderCalls += 1;
      assert.equal(pipeline, "raw-v1");
      capturedPromptVersion = promptVersion;
      return {
        async analyze(request) {
          const response = responseFor(
            request,
            FIXED_TIME,
            GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
          );
          response.observations[0].narrative.title = "  Evaluation observation  ";
          return response;
        },
      };
    },
    stdout: (value) => output.push(value),
    stderr: (value) => output.push(value),
  });

  assert.equal(code, 0);
  assert.equal(legacyProviderCalls, 0);
  assert.equal(rawV1ProviderCalls, 1);
  assert.equal(capturedPromptVersion, GEMINI_MODEL_OBSERVATION_PROMPT_VERSION);
  const resultText = await readFile(outputPath, "utf8");
  const result = JSON.parse(resultText);
  assert.equal(result.evaluation.pipeline, "raw-v1");
  assert.equal(result.evaluation.modelName, "gemini-test-model");
  assert.equal(
    result.evaluation.promptVersion,
    GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
  );
  assert.equal(result.evaluation.contractVersion, PHOTO_EVALUATION_CONTRACT_VERSION);
  assert.equal(result.evaluation.durationMs, 125);
  assert.equal(result.evaluation.imageCount, 1);
  assert.equal(result.evaluation.observationCount, 1);
  assert.equal(
    result.response.observations[0].narrative.title,
    "Evaluation observation",
  );
  assert.equal(
    result.response.modelExecution.promptVersion,
    GEMINI_MODEL_OBSERVATION_PROMPT_VERSION,
  );
  assert.equal(await readFile(legacyBaselinePath, "utf8"), baseline);
  for (const forbidden of [
    jpegPath,
    EVALUATION_ASSET_REFERENCE_PREFIX,
    "test-only-fake-key",
    "inlineData",
    "rawPayload",
    "recoverableIssues",
    "filePath",
  ]) {
    assert.equal(resultText.includes(forbidden), false);
  }
  assert.match(output[0], /"pipeline":"raw-v1"/);
});

test("result safety scan rejects local paths and internal reference IDs recursively", async (t) => {
  const { jpegPath } = await fixture(t);
  const prepared = prepare(manifest(jpegPath));
  const response = responseFor(prepared.request);
  response.observations[0].narrative.reason = `Unsafe ${jpegPath}`;
  assert.throws(
    () => buildPhotoEvaluationResult({
      prepared,
      response,
      model: "gemini-test-model",
      startedAt: FIXED_TIME,
      completedAt: FIXED_TIME,
      durationMs: 1,
    }),
    { code: "unsafe_output" },
  );

  const secret = "test-only-evaluation-api-secret";
  const secretResponse = responseFor(prepared.request);
  secretResponse.observations[0].narrative.reason = `Unsafe ${secret}`;
  assert.throws(
    () => buildPhotoEvaluationResult({
      prepared,
      response: secretResponse,
      model: "gemini-test-model",
      startedAt: FIXED_TIME,
      completedAt: FIXED_TIME,
      durationMs: 1,
      forbiddenValues: [secret],
    }),
    { code: "unsafe_output" },
  );
});

test("actual mode without explicit opt-in exits before Provider construction", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  let providerCalls = 0;
  const errors = [];
  const code = await runPhotoEvaluationCli({
    argv: ["--manifest", manifestPath, "--output", outputPath],
    env: {},
    providerFactory: () => { providerCalls += 1; },
    stdout: () => {},
    stderr: (value) => errors.push(value),
  });
  assert.equal(code, 1);
  assert.equal(providerCalls, 0);
  assert.match(errors[0], /"code":"not_enabled"/);
});

test("CLI explicitly emits only sanitized Provider diagnostics", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  const apiKey = "test-only-secret-api-key";
  const base64 = "test-only-base64-image-data";
  const modelSentence = "test-only-model-narrative";
  const errors = [];

  const code = await runPhotoEvaluationCli({
    argv: ["--manifest", manifestPath, "--output", outputPath],
    env: {
      RUN_GEMINI_PHOTO_EVAL: "true",
      GEMINI_API_KEY: apiKey,
      GEMINI_MODEL: "gemini-test-model",
    },
    providerFactory: () => ({
      async analyze() {
        throw new AIProviderError(
          "invalid_response",
          "Provider returned an invalid observation payload.",
          {
            cause: { apiKey, base64, modelSentence, filePath: jpegPath },
            diagnostic: createAIProviderDiagnostic("payload_validation", [
              {
                path: "$.observations[0].narrative.title",
                code: "forbidden_claim",
                message: modelSentence,
                actualValue: modelSentence,
              },
              {
                path: "$.observations[0].narrative.title",
                code: "forbidden_claim",
              },
              {
                path: "$.observations[0].secret-value-from-model",
                code: "unknown_field",
              },
              {
                path: "$.observations[0].narrative.reason",
                code: "unsafe-code<script>",
              },
            ]),
          },
        );
      },
    }),
    stdout: () => {},
    stderr: (value) => errors.push(value),
  });

  assert.equal(code, 1);
  assert.equal(errors.length, 1);
  const payload = JSON.parse(errors[0]);
  assert.deepEqual(payload, {
    error: "AIProviderError",
    code: "invalid_response",
    diagnostic: {
      stage: "payload_validation",
      issues: [
        {
          path: "$.observations[0].narrative.title",
          code: "forbidden_claim",
        },
        {
          path: "$.observations[0]",
          code: "unknown_field",
        },
      ],
    },
  });
  for (const forbidden of [
    "message",
    "actualValue",
    apiKey,
    base64,
    modelSentence,
    jpegPath,
    "secret-value-from-model",
    "unsafe-code",
  ]) {
    assert.equal(errors[0].includes(forbidden), false);
  }
  await assert.rejects(readFile(outputPath), { code: "ENOENT" });
});

test("raw-v1 request rejection emits only safe request_submission diagnostic", async (t) => {
  const { directory, jpegPath } = await fixture(t);
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "raw-v1-result.json");
  await writeFile(manifestPath, JSON.stringify(manifest(jpegPath)));
  const apiKey = "test-only-raw-v1-api-key";
  const base64 = "test-only-raw-v1-base64";
  const requestBody = "test-only-raw-v1-request-body";
  const schema = "test-only-raw-v1-schema";
  const upstreamBody = "test-only-upstream-response";
  const errors = [];

  const code = await runPhotoEvaluationCli({
    argv: [
      "--manifest",
      manifestPath,
      "--output",
      outputPath,
      "--pipeline",
      "raw-v1",
    ],
    env: {
      RUN_GEMINI_PHOTO_EVAL: "true",
      GEMINI_API_KEY: apiKey,
      GEMINI_MODEL: "gemini-test-model",
    },
    providerFactory: () => {
      throw new Error("Legacy Provider must not be selected.");
    },
    rawV1ProviderFactory: () => ({
      async analyze() {
        throw new AIProviderError(
          "internal_error",
          "Gemini request configuration is invalid.",
          {
            cause: {
              apiKey,
              base64,
              requestBody,
              schema,
              upstreamBody,
              httpStatus: 400,
              filePath: jpegPath,
            },
            diagnostic: createAIProviderDiagnostic("request_submission", [
              {
                path: "$",
                code: "upstream_request_rejected",
                message: upstreamBody,
              },
            ]),
          },
        );
      },
    }),
    stdout: () => {},
    stderr: (value) => errors.push(value),
  });

  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(errors[0]), {
    error: "AIProviderError",
    code: "internal_error",
    diagnostic: {
      stage: "request_submission",
      issues: [{
        path: "$",
        code: "upstream_request_rejected",
      }],
    },
  });
  for (const forbidden of [
    apiKey,
    base64,
    requestBody,
    schema,
    upstreamBody,
    jpegPath,
    "httpStatus",
    "message",
    "cause",
  ]) {
    assert.equal(errors[0].includes(forbidden), false);
  }
  await assert.rejects(readFile(outputPath), { code: "ENOENT" });
});

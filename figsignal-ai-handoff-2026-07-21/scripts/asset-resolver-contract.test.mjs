import assert from "node:assert/strict";
import test from "node:test";

import {
  ASSET_RESOLUTION_ERROR_CODE_VALUES,
  AssetResolutionError,
} from "../app/api/analyze/assets/asset-resolver.ts";

class StubAssetResolver {
  #assets = new Map();

  register(referenceId, asset) {
    if (asset.bytes.length === 0) {
      throw new AssetResolutionError("empty_asset", "Resolved image must not be empty.");
    }
    this.#assets.set(referenceId, {
      mimeType: asset.mimeType,
      bytes: new Uint8Array(asset.bytes),
    });
  }

  async resolve(asset) {
    const resolved = this.#assets.get(asset.referenceId);
    if (!resolved) {
      throw new AssetResolutionError("not_found", "Asset reference was not found.");
    }
    return {
      mimeType: resolved.mimeType,
      bytes: new Uint8Array(resolved.bytes),
    };
  }
}

test("resolved image contract exposes only MIME and bytes", async () => {
  const resolver = new StubAssetResolver();
  resolver.register("asset-1", {
    mimeType: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  });

  const resolved = await resolver.resolve({
    type: "internalReference",
    referenceId: "asset-1",
  });
  assert.deepEqual(Object.keys(resolved).sort(), ["bytes", "mimeType"]);
  assert.equal(resolved.mimeType, "image/png");
  assert.deepEqual([...resolved.bytes], [1, 2, 3]);

  resolved.bytes[0] = 99;
  const resolvedAgain = await resolver.resolve({
    type: "internalReference",
    referenceId: "asset-1",
  });
  assert.deepEqual([...resolvedAgain.bytes], [1, 2, 3]);
});

test("asset resolution error codes use one exact runtime source", () => {
  assert.deepEqual(ASSET_RESOLUTION_ERROR_CODE_VALUES, [
    "not_found",
    "access_denied",
    "unsupported_mime",
    "empty_asset",
    "too_large",
    "internal_error",
  ]);
});

test("AssetResolutionError preserves code and a non-enumerable cause safely", () => {
  const cause = {
    storageLocation: "test-only-storage-detail",
    sensitiveCredential: "test-only-sensitive-value",
  };
  const error = new AssetResolutionError(
    "internal_error",
    "Asset resolution failed.",
    { cause },
  );

  assert.equal(error.name, "AssetResolutionError");
  assert.equal(error.code, "internal_error");
  assert.equal(error.cause, cause);
  assert.equal(Object.keys(error).includes("cause"), false);
  assert.equal(error.message.includes(cause.storageLocation), false);
  assert.equal(error.message.includes(cause.sensitiveCredential), false);
});

test("stub resolver rejects missing and empty assets without network or filesystem access", async () => {
  const resolver = new StubAssetResolver();

  assert.throws(
    () => resolver.register("empty", { mimeType: "image/jpeg", bytes: new Uint8Array() }),
    (error) => error instanceof AssetResolutionError && error.code === "empty_asset",
  );
  await assert.rejects(
    resolver.resolve({ type: "internalReference", referenceId: "missing" }),
    (error) => error instanceof AssetResolutionError && error.code === "not_found",
  );
});

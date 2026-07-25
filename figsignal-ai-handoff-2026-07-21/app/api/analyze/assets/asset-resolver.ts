import type {
  AssetReference,
  SupportedImageMimeType,
} from "../contracts/ai-analysis-request.ts";

export type ResolvedImageAsset = {
  mimeType: SupportedImageMimeType;
  bytes: Uint8Array;
};

export interface AssetResolver {
  resolve(asset: AssetReference): Promise<ResolvedImageAsset>;
}

export const ASSET_RESOLUTION_ERROR_CODE_VALUES = [
  "not_found",
  "access_denied",
  "unsupported_mime",
  "empty_asset",
  "too_large",
  "internal_error",
] as const;

export type AssetResolutionErrorCode =
  (typeof ASSET_RESOLUTION_ERROR_CODE_VALUES)[number];

export class AssetResolutionError extends Error {
  readonly code: AssetResolutionErrorCode;
  declare readonly cause?: unknown;

  constructor(
    code: AssetResolutionErrorCode,
    message: string,
    options: { cause?: unknown } = {},
  ) {
    super(message);
    this.name = "AssetResolutionError";
    this.code = code;
    Object.defineProperty(this, "cause", {
      value: options.cause,
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
}

import {
  AIProviderError,
} from "../ai-provider.ts";

export const GEMINI_USER_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const GEMINI_USER_IMAGES_TOTAL_MAX_BYTES = 9 * 1024 * 1024;
export const GEMINI_REFERENCE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const GEMINI_OBSERVATION_MAX_OUTPUT_TOKENS = 4096;

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new AIProviderError(
      "internal_error",
      "Resolved image bytes are invalid.",
    );
  }

  let result = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? bytes[index + 1] : 0;
    const third = hasThird ? bytes[index + 2] : 0;
    const value = (first << 16) | (second << 8) | third;

    result += BASE64_ALPHABET[(value >> 18) & 63];
    result += BASE64_ALPHABET[(value >> 12) & 63];
    result += hasSecond ? BASE64_ALPHABET[(value >> 6) & 63] : "=";
    result += hasThird ? BASE64_ALPHABET[value & 63] : "=";
  }
  return result;
}

import type {
  TextReadingNormalization,
} from "./ai-model-observation-registry.ts";

export function normalizeAIModelTextReadingValue(
  value: string,
  normalization: TextReadingNormalization,
): string {
  switch (normalization) {
    case "jan_digits":
      return value.replace(/[ -]/gu, "");
    case "casefold_whitespace":
      return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ");
    case "unicode_whitespace":
      return value.normalize("NFC").replace(/\s+/gu, " ");
  }
}

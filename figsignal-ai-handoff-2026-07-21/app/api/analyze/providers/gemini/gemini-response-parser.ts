import {
  AIProviderError,
  createAIProviderDiagnostic,
} from "../ai-provider.ts";

type RecordValue = Record<string, unknown>;

function responseParsingError(message: string, cause?: unknown): AIProviderError {
  return new AIProviderError("invalid_response", message, {
    cause,
    diagnostic: createAIProviderDiagnostic("response_parsing"),
  });
}

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch (initialCause) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        // The safe provider error below retains only the parser cause.
      }
    }
    throw responseParsingError("Provider returned invalid JSON.", initialCause);
  }
}

export function parseGeminiObservationResponse(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.candidates) || value.candidates.length === 0) {
    throw responseParsingError("Provider returned no response candidate.");
  }

  const candidate = value.candidates[0];
  if (!isRecord(candidate)) {
    throw responseParsingError("Provider returned no response candidate.");
  }
  if (candidate.finishReason === "MAX_TOKENS") {
    throw responseParsingError("Provider response was truncated.");
  }
  if (candidate.finishReason !== "STOP") {
    throw responseParsingError("Provider response did not complete normally.");
  }

  const content = candidate.content;
  const parts = isRecord(content) && Array.isArray(content.parts) ? content.parts : [];
  const text = parts
    .flatMap((part) => isRecord(part) && typeof part.text === "string" ? [part.text] : [])
    .join("")
    .trim();
  if (!text) {
    throw responseParsingError("Provider returned an empty response.");
  }

  return parseJsonText(text);
}

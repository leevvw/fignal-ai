export type GeminiTextPart = { text: string };

export type GeminiInlineDataPart = {
  inlineData: {
    mimeType: string;
    data: string;
  };
};

export type GeminiContentPart = GeminiTextPart | GeminiInlineDataPart;

export type GeminiGenerationConfig = {
  maxOutputTokens: number;
  temperature: number;
  responseMimeType: "application/json";
  responseJsonSchema: unknown;
};

export type GeminiGenerateRequest = {
  model: string;
  systemInstruction: string;
  userContent: GeminiContentPart[];
  generationConfig: GeminiGenerationConfig;
  timeoutMs: number;
};

export type GeminiGenerateResponse = unknown;

export interface GeminiTransport {
  generate(request: GeminiGenerateRequest): Promise<GeminiGenerateResponse>;
}

export const GEMINI_TRANSPORT_ERROR_CODE_VALUES = [
  "not_configured",
  "authentication_failed",
  "rate_limited",
  "invalid_request",
  "timeout",
  "unavailable",
  "invalid_response",
] as const;

export type GeminiTransportErrorCode =
  (typeof GEMINI_TRANSPORT_ERROR_CODE_VALUES)[number];

export class GeminiTransportError extends Error {
  readonly code: GeminiTransportErrorCode;
  declare readonly cause?: unknown;

  constructor(
    code: GeminiTransportErrorCode,
    message: string,
    options: { cause?: unknown } = {},
  ) {
    super(message);
    this.name = "GeminiTransportError";
    this.code = code;
    Object.defineProperty(this, "cause", {
      value: options.cause,
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
}

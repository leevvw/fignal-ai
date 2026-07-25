import {
  GeminiTransportError,
  type GeminiGenerateRequest,
  type GeminiGenerateResponse,
  type GeminiTransport,
} from "./gemini-transport.ts";

const DEFAULT_ENDPOINT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export type FetchGeminiTransportOptions = {
  apiKey: string;
  fetchFn?: typeof fetch;
  endpointBaseUrl?: string;
};

function modelPath(model: string): string {
  const normalized = model.trim().replace(/^models\//, "");
  if (!normalized) {
    throw new GeminiTransportError("invalid_request", "Gemini model is not configured.");
  }
  return `models/${encodeURIComponent(normalized)}:generateContent`;
}

function httpErrorCode(status: number) {
  if (status === 400 || status === 404 || status === 422) return "invalid_request" as const;
  if (status === 401 || status === 403) return "authentication_failed" as const;
  if (status === 429) return "rate_limited" as const;
  return "unavailable" as const;
}

function httpErrorMessage(code: ReturnType<typeof httpErrorCode>): string {
  switch (code) {
    case "invalid_request": return "Gemini rejected the generated request.";
    case "authentication_failed": return "Gemini authentication failed.";
    case "rate_limited": return "Gemini rate limit was reached.";
    default: return "Gemini service is unavailable.";
  }
}

export class FetchGeminiTransport implements GeminiTransport {
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly endpointBaseUrl: string;

  constructor(options: FetchGeminiTransportOptions) {
    this.apiKey = options.apiKey.trim();
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.endpointBaseUrl = (options.endpointBaseUrl ?? DEFAULT_ENDPOINT_BASE_URL)
      .trim()
      .replace(/\/+$/, "");
  }

  async generate(request: GeminiGenerateRequest): Promise<GeminiGenerateResponse> {
    if (!this.apiKey) {
      throw new GeminiTransportError("not_configured", "Gemini API key is not configured.");
    }
    if (!this.endpointBaseUrl) {
      throw new GeminiTransportError("invalid_request", "Gemini endpoint is not configured.");
    }
    if (typeof request.timeoutMs !== "number" || !Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0) {
      throw new GeminiTransportError("invalid_request", "Gemini timeout must be a positive finite number.");
    }

    const url = `${this.endpointBaseUrl}/${modelPath(request.model)}`;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: request.systemInstruction }] },
      contents: [{ role: "user", parts: request.userContent }],
      generationConfig: request.generationConfig,
    });
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs);

    try {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body,
          signal: controller.signal,
        });
      } catch (cause) {
        if (timedOut) {
          throw new GeminiTransportError("timeout", "Gemini request timed out.", { cause });
        }
        throw new GeminiTransportError("unavailable", "Gemini network request failed.", { cause });
      }

      if (timedOut) {
        throw new GeminiTransportError("timeout", "Gemini request timed out.");
      }
      if (!response.ok) {
        // Consume the untrusted error response without exposing it through public fields.
        await response.text().catch(() => "");
        if (timedOut) {
          throw new GeminiTransportError("timeout", "Gemini request timed out.");
        }
        const code = httpErrorCode(response.status);
        throw new GeminiTransportError(code, httpErrorMessage(code), {
          cause: { status: response.status },
        });
      }

      try {
        const payload = await response.json() as unknown;
        if (timedOut) {
          throw new GeminiTransportError("timeout", "Gemini request timed out.");
        }
        return payload;
      } catch (cause) {
        if (cause instanceof GeminiTransportError) throw cause;
        if (timedOut) {
          throw new GeminiTransportError("timeout", "Gemini request timed out.", { cause });
        }
        throw new GeminiTransportError(
          "invalid_response",
          "Gemini returned a non-JSON success response.",
          { cause },
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

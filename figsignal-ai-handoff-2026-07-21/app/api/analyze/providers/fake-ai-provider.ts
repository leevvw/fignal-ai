import type { EvidenceKey, TextIntegrity } from "../contracts/common.ts";
import type { AIAnalysisRequestDto } from "../contracts/ai-analysis-request.ts";
import type {
  AIImageObservation,
  AIObservationResponseDto,
} from "../contracts/ai-observation-response.ts";
import type { AIProvider } from "./ai-provider.ts";

export type FakeAIProviderOptions = {
  completedAt?: string;
  clock?: () => string;
  modelName?: string;
  modelVersion?: string | null;
};

const defaultClock = () => new Date().toISOString();

function textIntegrityFor(evidenceKey: EvidenceKey): TextIntegrity {
  switch (evidenceKey) {
    case "facePaint":
    case "figureFull":
    case "accessories":
      return "not_applicable";
    case "boxFront":
    case "boxBack":
    case "barcode":
    case "baseMark":
    case "purchaseProof":
      return "coherent";
  }
}

function observationFor(
  image: AIAnalysisRequestDto["images"][number],
): AIImageObservation {
  return {
    imageId: image.imageId,
    evidenceKey: image.evidenceKey,
    status: "match",
    quality: {
      readable: true,
      issues: ["none"],
      recaptureNeeded: false,
    },
    identityCheck: {
      status: "unclear",
      observedProductNumber: null,
      observedProductName: null,
      reason: "Fake provider does not inspect product identity.",
    },
    textIntegrity: textIntegrityFor(image.evidenceKey),
    signals: [],
    narrative: {
      title: "테스트용 사진 관찰",
      visibleEvidence: "요청 이미지가 테스트 관찰 대상으로 포함되었습니다.",
      reason: "테스트용 관찰이며 명확한 위험 신호를 생성하지 않았습니다.",
      userAction: null,
    },
  };
}

export class FakeAIProvider implements AIProvider {
  private readonly completedAt?: string;
  private readonly clock: () => string;
  private readonly modelName: string;
  private readonly modelVersion: string | null;

  constructor(options: FakeAIProviderOptions = {}) {
    this.completedAt = options.completedAt;
    this.clock = options.clock ?? defaultClock;
    this.modelName = options.modelName ?? "fake-observation-model";
    this.modelVersion = options.modelVersion === undefined ? "1" : options.modelVersion;
  }

  async analyze(request: AIAnalysisRequestDto): Promise<AIObservationResponseDto> {
    return {
      analysisId: request.analysisId,
      observations: request.images.map(observationFor),
      referenceMatches: [],
      modelExecution: {
        provider: "fake",
        modelName: this.modelName,
        modelVersion: this.modelVersion,
        promptVersion: null,
        knowledgeVersion: null,
        completedAt: this.completedAt ?? this.clock(),
      },
      contractVersion: request.contractVersion,
    };
  }
}

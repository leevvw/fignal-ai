import type {
  EvidenceKey,
  IdentityCheckStatus,
  ObservationStatus,
} from "../contracts/common.ts";
import type {
  ModelSignalCode,
} from "./ai-model-observation-registry.ts";

export const IDENTITY_REASON_TEMPLATES = {
  match: "사진에서 확인된 제품 식별 정보가 선택한 상품 정보와 일치합니다.",
  mismatch: "사진에서 확인된 제품 식별 정보가 선택한 상품 정보와 일치하지 않습니다.",
  unclear: "현재 사진에서는 제품 식별 정보를 충분히 확인하기 어렵습니다.",
} as const satisfies Record<IdentityCheckStatus, string>;

export const OBSERVATION_TITLE_TEMPLATES = {
  match: "명확한 위험 신호가 관찰되지 않음",
  concern: "추가 확인이 필요한 특징이 관찰됨",
  unclear: "현재 사진으로는 충분히 확인하기 어려움",
} as const satisfies Record<ObservationStatus, string>;

export const OBSERVATION_REASON_TEMPLATES = {
  concern: "추가 확인이 필요한 관찰이지만, 이 항목만으로 정품 또는 가품을 확정할 수 없습니다.",
  unclear: "사진 품질 또는 식별 정보가 충분하지 않아 판단을 보류했습니다.",
  match: "명확한 위험 신호가 없다는 의미이며 정품 인증을 의미하지 않습니다.",
} as const satisfies Record<ObservationStatus, string>;

export const SIGNAL_VISIBLE_EVIDENCE_TEMPLATES = {
  unexpected_visible_text: "사진에서 추가 검토가 필요한 문자가 관찰되었습니다.",
  garbled_print: "사진의 문자 인쇄가 일관된 형태로 판독되지 않았습니다.",
  paint_boundary_irregularity: "도색 경계에서 추가 검토가 필요한 형태가 관찰되었습니다.",
  base_mark_text_anomaly: "받침대 각인 문자에서 추가 검토가 필요한 형태가 관찰되었습니다.",
  jan_mismatch: "사진에서 판독된 JAN 정보가 등록된 상품 정보와 일치하지 않습니다.",
  product_number_mismatch: "사진에서 판독된 제품 번호가 등록된 상품 정보와 일치하지 않습니다.",
  cross_image_barcode_conflict: "서로 다른 사진에서 판독된 바코드 정보가 서로 일치하지 않습니다.",
} as const satisfies Record<ModelSignalCode, string>;

export const RECAPTURE_ACTION_TEMPLATES = {
  boxFront: "반사를 줄이고 박스 정면 전체가 수평으로 보이도록 다시 촬영해 주세요.",
  boxBack: "박스 뒷면의 제품 정보와 경고문이 읽히도록 가까이에서 다시 촬영해 주세요.",
  barcode: "바코드와 아래 숫자 전체가 수평으로 선명하게 보이도록 다시 촬영해 주세요.",
  baseMark: "받침대 각인 전체에 초점을 맞춰 다시 촬영해 주세요.",
  facePaint: "얼굴의 반사를 줄이고 눈과 입 도색이 선명하게 보이도록 다시 촬영해 주세요.",
  figureFull: "피규어 본체 전체가 잘리지 않고 선명하게 보이도록 다시 촬영해 주세요.",
  accessories: "구성품 전체가 겹치지 않고 선명하게 보이도록 다시 촬영해 주세요.",
  purchaseProof: "개인정보를 가린 뒤 상품명과 구매 정보가 읽히도록 다시 촬영해 주세요.",
} as const satisfies Record<EvidenceKey, string>;

export const IDENTITY_MISMATCH_VISIBLE_EVIDENCE =
  "사진의 제품 식별 정보가 선택한 상품 정보와 충돌합니다.";
export const GARBLED_TEXT_VISIBLE_EVIDENCE =
  "사진의 문자 영역이 일관된 문장으로 판독되지 않았습니다.";
export const QUALITY_LIMIT_VISIBLE_EVIDENCE =
  "사진 품질 또는 역할의 핵심 정보 판독 문제로 일부 세부 정보를 충분히 확인하기 어렵습니다.";
export const IDENTITY_UNCLEAR_VISIBLE_EVIDENCE =
  "사진에서 제품 식별 정보를 충분히 확인하지 못했습니다.";

export const MATCH_VISIBLE_EVIDENCE_FALLBACK =
  "현재 사진에서 서버가 확인할 수 있는 명확한 위험 신호는 발견되지 않았습니다.";
export const UNCLEAR_VISIBLE_EVIDENCE_FALLBACK =
  "현재 사진만으로는 필요한 세부 정보를 충분히 확인하기 어렵습니다.";

export const CONCERN_REVIEW_ACTION =
  "다른 사진과 신뢰할 수 있는 참조 자료를 함께 확인해 주세요.";
export const MATCH_CANDIDATE_REVIEW_ACTION =
  "관찰된 특징을 다른 사진이나 신뢰할 수 있는 참조 자료와 함께 확인해 주세요.";
export const CORE_IDENTITY_UNCLEAR_ACTION =
  "제품 번호나 바코드 등 식별 정보가 보이는지 추가로 확인해 주세요.";
export const NON_CORE_UNCLEAR_ACTION =
  "다른 역할의 사진과 함께 확인해 주세요.";

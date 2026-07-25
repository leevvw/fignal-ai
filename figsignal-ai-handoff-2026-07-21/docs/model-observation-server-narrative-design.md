# 모델 관찰과 서버 narrative 분리 구현 명세

## 1. 문서 상태와 목적

이 문서는 모델 전용 raw observation 계약을 구현하기 위한 **raw v1 확정 명세**이다. 모델이 사진에서 관찰 후보를 만들고, 서버가 이를 검증·정제한 뒤 status와 사용자용 narrative를 결정하도록 책임을 분리한다.

구현 상태: origin-aware Signal Registry, Text Reading Registry, model-only raw 타입, Registry 불변조건 테스트, fatal structural validator, recoverable sanitizer, deterministic server-derived signal 계산기, reason 없는 observation identity policy, visual quality와 barcode role task fitness를 분리한 recapture policy, deterministic observation status policy, 완성 `AIObservationSignal[]` signal assembler, deterministic observation narrative composer, 완성 `AIImageObservation[]`·`AIReferenceMatch[]`·`AIObservationResponseDto` assembler, provider-neutral raw v1 orchestration과 병렬 Gemini Schema v3·Prompt-3까지 완료되었다. 기존 Gemini Adapter 전환과 실제 Schema v3 smoke test는 아직 구현·실행하지 않았다.

```text
Gemini raw payload
→ fatal 구조 검증
→ recoverable 항목 정제
→ text reading 정규화
→ server-derived signal 계산
→ 서버 identity·recapture 계산
→ 서버 status 계산
→ 서버 narrative composer
→ AIObservationResponseDto
```

최종 정가품 verdict, 확률, confidence와 보고서 요약은 이 명세의 범위가 아니다. 이 문서의 `ObservationStatus`는 사진 한 장의 관찰 상태이며 최종 verdict가 아니다.

현재 신규 Provider는 기존 `/api/analyze` route에서 사용하지 않는다. 따라서 이 명세를 단계적으로 구현해도 기존 서비스 동작에는 즉시 영향을 주지 않는다.

## 2. 배경과 현재 구조의 문제

두 번째 실사진 평가에서 payload validator가 다음 위반을 차단했다.

```text
$.observations[1].narrative.reason
  forbidden_claim
  ungrounded_official_comparison

$.observations[2].narrative.reason
  ungrounded_barcode_claim
```

프롬프트만 강화해도 모델의 자유 서술이 정책을 반복적으로 위반했다. 현재 `AIObservationPayload`는 완성 DTO의 `AIImageObservation`을 재사용하므로 모델이 다음 서버 소유 값까지 생성한다.

- 최종 observation `status`
- `quality.recaptureNeeded`
- `identityCheck.status`와 `identityCheck.reason`
- narrative 전체
- `modelScore`
- reference match의 설명 문장

이 결합은 자유 문장 하나의 위반 때문에 사진 전체 payload를 폐기하게 하고, 직접 관찰과 비교 근거 부족을 같은 방식으로 처리하게 만든다. raw v1은 모델 출력의 범위를 관찰 후보로 줄이고, 구조 오류와 제거 가능한 의미 오류를 명시적으로 분리한다.

## 3. 전체 책임 경계

```text
Gemini raw payload
  quality readable·issues
  관찰된 제품 번호·이름
  textIntegrity
  등록된 text reading
  등록된 signal 후보
  raw reference match 연결
        │
        ▼
Raw structural validator
  타입·enum·좌표·배열·요청 연결 검사
  fatal issue가 있으면 전체 실패
        │
        ▼
Adapter sanitizer
  model-candidate Registry 허용 범위 검사
  문자열 정규화
  recoverable 항목 제거
  path·code diagnostic 기록
        │
        ▼
Server-derived signal policy
  정제된 text reading과 요청 metadata 비교
  mismatch·cross-image conflict signal 생성
        │
        ▼
Server observation policy
  identity status 계산
  recaptureNeeded 계산
  observation status 계산
        │
        ▼
Signal assembler
  model-candidate 중복 병합
  server-derived signal 복사
  Registry 순서의 AIObservationSignal[] 생성
        │
        ▼
Server narrative composer
  고정 title
  구조화 정보 기반 visibleEvidence·reason
  역할별 userAction
        │
        ▼
AI image observation assembler
  imageId 기준 정책 결과 결합
  모든 중첩 객체·배열 깊은 복사
  AIImageObservation[] 생성
        │
        ▼
AI reference match assembler
  case·image·signal 직접 연결 재확인
  similarity별 고정 reason 부착
  AIReferenceMatch[] 생성
        │
        ▼
AI observation response assembler
  request의 analysisId·contractVersion 부착
  Adapter가 제공한 modelExecution 복사
  완성 하위 구조 깊은 복사
        │
        ▼
AIObservationResponseDto
  서버가 완성한 안전한 observation
        │
        ▼
서버 최종 verdict 정책 (별도 단계)
```

모델 출력은 **관찰 후보**이고, 완성 DTO는 **서버가 승인·계산·작성한 결과**이다.

## 4. raw v1 확정 구조

기존 `AIObservationPayload`를 즉시 제거하지 않고 다음 model-only 타입을 별도 파일에 병렬 추가한다.

```ts
type AIModelObservationPayload = {
  observations: AIModelImageObservation[];
  referenceMatches: AIModelReferenceMatch[];
};

type AIModelImageObservation = {
  imageId: string;
  evidenceKey: EvidenceKey;

  quality: {
    readable: boolean;
    issues: ImageQualityIssue[];
  };

  identity: {
    observedProductNumber: string | null;
    observedProductName: string | null;
  };

  textIntegrity: TextIntegrity;
  textReadings: AIModelTextReading[];
  signals: AIModelObservationSignal[];
};

type AIModelObservationSignal = {
  signalCode: ModelCandidateSignalCode;
  severity: "info" | "weak";
  region: NormalizedImageRegion | null;
  observedValue: string | null;
  expectedValue: null;
  referenceIds: string[];
};

type AIModelReferenceMatch = {
  caseId: string;
  similarity: ReferenceSimilarity;
  imageIds: string[];
  signalCodes: ModelCandidateSignalCode[];
};
```

### 4.1 모델에서 제거하는 필드

| 제거 필드 | 이유 | 새 책임자 |
|---|---|---|
| observation `status` | 검증된 signal·identity·text·quality의 정책 결과 | 서버 status policy |
| `quality.recaptureNeeded` | 역할별 핵심 판독 가능성과 quality를 조합한 정책 결과 | 서버 recapture policy |
| `identity.status` | 관찰 문자열과 요청 제품 metadata를 비교한 결과 | 서버 identity policy |
| `identityCheck.reason` | 결론형 자유 문장 | 서버 narrative composer |
| narrative 전체 | 정책 위반이 반복된 자유 문장 | 서버 narrative composer |
| signal `modelScore` | Gemini의 비보정 점수를 계약 신호로 사용하지 않음 | Gemini Adapter는 완성 DTO에서 `null` 부착 |
| reference match `reason` | 검증된 연결에서 생성할 설명 | 서버 narrative composer |
| `visibleFacts` | 범용 자유 문자열 범위가 넓고 초기 Registry를 안정적으로 확정하기 어려움 | raw v1에서 제외 |

향후 calibrated CNN처럼 점수 의미와 보정 절차가 별도로 정의된 Provider는 완성 `AIObservationSignal.modelScore`를 채울 수 있다. Gemini Adapter는 raw v1 signal에 점수를 요청하지 않으며 완성 DTO에 항상 `modelScore: null`을 부착한다.

### 4.2 `visibleFacts` 결정

raw v1에는 `visibleFacts`와 Fact Registry를 포함하지 않는다.

이유:

- `factCode`와 자유 `observedValue`가 text reading 및 signal과 중복된다.
- 초기 평가 문제는 문자 판독과 근거 없는 결론이므로 제한된 Text Reading Registry와 Signal Registry로 해결할 수 있다.
- 범용 fact를 먼저 열면 모델이 사용자에게 노출될 문장 후보를 다시 생성하는 우회 통로가 된다.

로고 존재, 포장 창 모양처럼 signal이 아닌 관찰 사실이 반복 평가에서 필요하다고 확인된 뒤 별도 Fact Registry 제안으로 추가한다. raw v1 구현자는 임의의 `factCode`나 `visibleFacts` 필드를 추가하지 않는다.

## 5. Signal Registry

### 5.1 Registry 타입

```ts
type SignalOrigin =
  | "model_candidate"
  | "server_derived";

type ModelCandidateSignalGrounding = {
  type: "direct_observation";
  observedValueRequired: boolean;
  expectedValueRequired: false;
};

type ServerDerivedSignalGrounding =
  | {
      type: "product_metadata";
      readingKind: "jan_code";
      productField: "janCode";
      requiredCompleteness: "complete";
    }
  | {
      type: "product_metadata";
      readingKind: "product_number";
      productField: "nendoroidNumber";
      requiredCompleteness: "complete";
    }
  | {
      type: "cross_image";
      readingKind: "jan_code";
      requiredCompleteness: "complete";
      minimumImages: 2;
    };

type SignalDefinition =
  | {
      code: string;
      origin: "model_candidate";
      allowedEvidenceKeys: readonly EvidenceKey[];
      grounding: ModelCandidateSignalGrounding;
      allowedSeverities: readonly ("info" | "weak")[];
    }
  | {
      code: string;
      origin: "server_derived";
      allowedEvidenceKeys: readonly EvidenceKey[];
      grounding: ServerDerivedSignalGrounding;
      allowedSeverities: readonly ["clear"];
    };

const MODEL_SIGNAL_DEFINITIONS = [
  // 초기 7개 definition
] as const satisfies readonly SignalDefinition[];

type ModelSignalDefinition =
  (typeof MODEL_SIGNAL_DEFINITIONS)[number];

type ModelSignalCode =
  ModelSignalDefinition["code"];

type ModelCandidateSignalCode =
  Extract<
    ModelSignalDefinition,
    { origin: "model_candidate" }
  >["code"];

type ServerDerivedSignalCode =
  Extract<
    ModelSignalDefinition,
    { origin: "server_derived" }
  >["code"];
```

Registry 배열을 `as const satisfies readonly SignalDefinition[]`로 정의하고 전체 code와 origin별 code union을 해당 배열에서 파생한다. Schema, validator, sanitizer, server-derived signal 계산기와 composer가 이 Registry를 단일 원천으로 사용한다.

`origin`과 `grounding`을 함께 discriminated union으로 묶어 다음 잘못된 조합을 타입 단계에서 금지한다.

- `model_candidate + product_metadata`
- `model_candidate + cross_image`
- `model_candidate + clear`
- `server_derived + direct_observation`
- `server_derived + info/weak`

두 `product_metadata` variant는 잘못된 `jan_code ↔ nendoroidNumber` 또는 `product_number ↔ janCode` 조합도 금지한다. validator와 계산기가 `signalCode`별 `switch`로 reading kind, product field, completeness 또는 이미지 수를 다시 선언해서는 안 된다.

raw v1에는 `official_reference`와 `reviewed_case` grounding variant를 미리 넣지 않는다. 해당 server-derived signal code를 도입할 때 필요한 reference 관계를 포함한 새 union variant로 확장한다.

### 5.2 Origin별 생성 책임

**Model-candidate signal**은 Gemini가 사진 자체에서 후보로 생성할 수 있다. 다음 규칙을 적용한다.

- 정제된 `observedValue`는 내부 sanitized observation에 보존할 수 있다.
- raw payload의 `expectedValue`는 항상 `null`이다.
- metadata 또는 reference grounding이 없다는 이유로 severity를 낮추지 않는다.
- raw v1에서는 `info` 또는 `weak`만 허용하며 `clear`는 금지한다.
- final status에 직접 `concern`을 만들지 않는다.
- 사용자 narrative에 원문을 직접 복사하지 않는다.

예: `unexpected_visible_text`, `garbled_print`, `paint_boundary_irregularity`, `base_mark_text_anomaly`.

**Server-derived signal**은 Gemini가 생성하지 않는다. 서버 순수 함수가 sanitized text reading과 요청 metadata 또는 서로 다른 이미지 reading을 비교해 생성한다.

- Gemini raw Schema의 enum에 포함하지 않는다.
- raw payload 타입의 `ModelCandidateSignalCode`에도 포함하지 않는다.
- 서버 계산 조건을 만족할 때만 severity `clear`로 생성한다.
- 계산 조건을 만족하지 않으면 signal을 생성하지 않으며 downgrade도 하지 않는다.
- Gemini가 Schema를 우회해 이 code를 반환하면 해당 항목만 제거하고 `server_derived_signal_from_model_removed`를 기록한다.
- 이 위반은 recoverable이며 payload 전체를 실패시키지 않는다.

예: `jan_mismatch`, `product_number_mismatch`, `cross_image_barcode_conflict`.

### 5.3 초기 Signal Registry

| code | origin | 허용 사진 역할 | grounding 세부 조건 | observedValue | expectedValue | 허용 severity | 생성 책임 |
|---|---|---|---|---|---|---|---|
| `unexpected_visible_text` | `model_candidate` | `boxFront`, `boxBack`, `barcode`, `baseMark` | `direct_observation`; 필수 | 모델의 정제 후보 | 항상 `null` | `info`, `weak` | Gemini 후보 → sanitizer 승인 |
| `garbled_print` | `model_candidate` | `boxFront`, `boxBack`, `barcode`, `baseMark`, `purchaseProof` | `direct_observation`; 필수 | 모델의 정제 후보 | 항상 `null` | `weak` | Gemini 후보 → sanitizer 승인 |
| `paint_boundary_irregularity` | `model_candidate` | `facePaint`, `figureFull` | `direct_observation`; 필수 | 모델의 정제 후보 | 항상 `null` | `weak` | Gemini 후보 → sanitizer 승인 |
| `base_mark_text_anomaly` | `model_candidate` | `baseMark` | `direct_observation`; 필수 | 모델의 정제 후보 | 항상 `null` | `weak` | Gemini 후보 → sanitizer 승인 |
| `jan_mismatch` | `server_derived` | `barcode`, `boxBack` | `product_metadata`; `jan_code`; `janCode`; `complete` | sanitized reading | 요청 `janCode` | 정확히 `clear` | 서버 계산기 |
| `product_number_mismatch` | `server_derived` | `boxFront`, `boxBack`, `barcode`, `baseMark` | `product_metadata`; `product_number`; `nendoroidNumber`; `complete` | sanitized reading | 요청 제품 번호 | 정확히 `clear` | 서버 계산기 |
| `cross_image_barcode_conflict` | `server_derived` | `barcode`, `boxBack` | `cross_image`; `jan_code`; `complete`; 서로 다른 이미지 최소 2개 | `null` | `null` | 정확히 `clear` | 서버 계산기 |

raw v1에서는 직접 관찰 신호에 `clear`를 허용하지 않는다. `unexpected`와 `anomaly`는 비교 기준 없이 과대해석될 위험이 있고, `garbled_print`와 `paint_boundary_irregularity`의 조건부 clear 기준도 현재 Registry에서 기계적으로 표현되지 않기 때문이다. 향후 촬영 품질, 영역 또는 복수 관찰 같은 clear 조건을 Registry 필드로 명시할 수 있을 때 별도 계약 변경으로 확장한다.

`garbled_print` signal이 `weak`이어도 문자 적용 역할의 검증된 `textIntegrity=garbled`는 서버 status 정책에 따라 `concern`을 만들 수 있다. 따라서 모델 signal severity를 높이지 않고도 명확한 문자열 깨짐을 처리할 수 있다.

`cross_image_barcode_conflict`에는 특정 정답값이 없다. 서로 다른 요청 이미지에서 얻은 complete `jan_code` reading 두 개 이상의 정규화 값이 서로 다르다는 사실이 grounding이다.

- 서버가 생성한 signal의 `expectedValue`는 `null`이다.
- 서버가 생성한 signal의 `observedValue`도 `null`이며 비교 값은 `textReadings`에서만 가져온다.
- 비교한 JAN 값들은 sanitized 내부 데이터와 계산 과정에서만 사용한다.
- 어느 값을 정답 또는 기대값으로 선택하지 않는다.
- 두 값을 narrative, diagnostic 또는 사용자 응답에 그대로 기록하지 않는다.

초기 목록에는 `official_reference`와 `reviewed_case` grounding signal을 넣지 않는다. 공식 레이아웃 차이 또는 reviewed case 유사성은 비교 기준과 의미가 code별로 합의된 뒤 Registry 타입과 server-derived code를 함께 확장한다.

Gemini raw Schema의 `signalCode` enum은 Registry 전체 7개가 아니라 `origin="model_candidate"`인 네 code에서만 생성한다. Runtime validator는 Schema 우회를 전제로 전체 Registry를 조회하되, server-derived code가 들어오면 recoverable 제거한다.

### 5.4 알 수 없는 signal code

알 수 없는 `signalCode`는 payload 전체를 실패시키지 않고 해당 signal만 제거한다.

- diagnostic: `unknown_signal_code_removed`
- path: 해당 `signals[index].signalCode`
- signal 값은 diagnostic, 로그, 결과에 남기지 않는다.
- 제거된 signal을 참조하는 raw reference match도 연결이 성립하지 않으므로 recoverable하게 제거하고 `reference_match_removed`를 기록한다.

이 선택은 모델이 Registry 밖의 code 하나를 생성했다는 이유로 다른 사진의 유효 관찰을 잃지 않으면서, 미등록 신호가 status에 영향을 주는 것을 막는다.

## 6. Text Reading Registry

### 6.1 타입

```ts
type AIModelTextReading = {
  kind: ModelTextReadingKind;
  value: string;
  completeness: "complete" | "partial";
  region: NormalizedImageRegion | null;
};
```

raw v1의 `ModelTextReadingKind`는 다음 다섯 값만 허용한다.

```text
jan_code
product_number
manufacturer
copyright
warning_text
```

범용 `other`는 허용하지 않는다.

### 6.2 kind별 규칙

| kind | 허용 사진 역할 | 문자 형식 | 최대 길이 | completeness | 사용자 자동 표시 | 비교 metadata | 중복 처리 |
|---|---|---|---:|---|---|---|---|
| `jan_code` | `barcode`, `boxBack` | ASCII 숫자와 내부 공백·하이픈만; 비교 시 공백·하이픈 제거 | 32 | `complete`, `partial` | `complete`만 안전 템플릿에서 표시 가능 | `product.janCode` | 같은 kind와 정규화 숫자가 같으면 첫 항목만 유지 |
| `product_number` | `boxFront`, `boxBack`, `barcode`, `baseMark` | Unicode 문자·ASCII 숫자·내부 공백·`-`, `#` | 40 | `complete`, `partial` | 표시 가능하나 결론 문장에 사용 금지 | `product.nendoroidNumber` | 같은 kind와 case-fold·공백 정규화 값이 같으면 첫 항목만 유지 |
| `manufacturer` | `boxFront`, `boxBack`, `baseMark` | Unicode 문자·숫자·내부 공백·`.`, `&`, `'`, `-` | 80 | `complete`, `partial` | `complete`만 표시 가능 | `product.manufacturer` | 같은 kind와 case-fold·공백 정규화 값이 같으면 첫 항목만 유지 |
| `copyright` | `boxBack`, `baseMark` | 제어문자와 줄바꿈을 제외한 Unicode 문자열 | 120 | `complete`, `partial` | 자동 표시하지 않음 | 없음 | 같은 kind와 Unicode·공백 정규화 값이 같으면 첫 항목만 유지 |
| `warning_text` | `boxBack` | 제어문자와 줄바꿈을 제외한 Unicode 문자열 | 160 | `complete`, `partial` | 자동 표시하지 않음 | 없음 | 같은 kind와 Unicode·공백 정규화 값이 같으면 첫 항목만 유지 |

공통 규칙:

- 앞뒤 공백을 제거하고 내부 연속 공백은 비교용 normalization에서 하나로 합친다. 저장할 sanitized 값의 내부 공백은 유지한다.
- 빈 문자열, 제어문자, 줄바꿈, 길이 초과는 해당 reading만 제거한다.
- 역할 불일치는 해당 reading만 제거한다.
- 제거 diagnostic은 각각 `unsafe_text_reading_removed`, `text_reading_role_mismatch`를 사용한다.
- 동일 observation 안의 중복 reading은 첫 번째 원래 배열 항목만 유지하고 후속 항목을 제거하며 `duplicate_text_reading_removed`를 기록한다.
- 같은 kind이지만 정규화 값이 다른 reading은 모두 내부에 보존한다. 서버 비교 정책이 충돌 여부를 계산하며 composer가 임의로 하나를 정답으로 선택하지 않는다.
- `partial` reading은 mismatch signal의 단독 grounding으로 사용할 수 없다.
- sanitized `value`도 사용자에게 그대로 자동 노출하지 않는다. 표의 허용 항목만 서버 템플릿에서 제한적으로 사용할 수 있다.

## 7. Raw 검증 결과와 오류 분류

### 7.1 반환 타입

```ts
type RawPayloadValidationResult<T> =
  | {
      success: true;
      data: T;
      recoverableIssues: SafeValidationDiagnostic[];
    }
  | {
      success: false;
      fatalIssues: SafeValidationDiagnostic[];
    };
```

`success: true`의 `data`는 원본 타입 단언이 아니라 정규화·제거가 끝난 sanitized data이다. issue에는 정제된 `path`, `code`만 포함하며 원시 값과 message는 포함하지 않는다.

### 7.2 fatal issue

다음은 payload 전체의 연결이나 구조를 신뢰할 수 없으므로 전체 실패이다.

- 최상위 객체 또는 필수 `observations`, `referenceMatches` 배열 형식 오류
- 요청 이미지 수와 observation 수 불일치
- 누락·중복·요청에 없는 observation `imageId`
- observation의 `evidenceKey`가 요청 이미지와 불일치
- 필수 객체, 배열, boolean 또는 nullable 필드의 타입 오류
- `ImageQualityIssue`, `TextIntegrity`, `SignalSeverity`, `ReferenceSimilarity` 등 공통 enum 형식 오류
- 유한하지 않은 좌표 또는 `NormalizedImageRegion` 범위 오류
- 요청에 없는 공식 reference ID, reviewed case ID 또는 image ID 연결
- 중복 ID 때문에 항목 관계를 하나로 결정할 수 없는 경우

fatal issue가 하나라도 있으면 sanitizer와 서버 정책을 실행하지 않는다.

### 7.3 recoverable issue

다음은 해당 항목을 제거·정규화한 뒤 나머지 observation을 사용할 수 있다.

| 문제 | 처리 | diagnostic code |
|---|---|---|
| 알 수 없는 signal code | signal 제거 | `unknown_signal_code_removed` |
| 모델이 server-derived signal code 반환 | signal 제거 | `server_derived_signal_from_model_removed` |
| 역할에 허용되지 않은 signal | signal 제거 | `signal_role_mismatch_removed` |
| Registry에 허용되지 않은 severity | signal 제거 | `signal_severity_not_allowed_removed` |
| model-candidate signal의 non-null expectedValue | `expectedValue=null` | `unexpected_expected_value_removed` |
| signal 문자열 sanitizer 실패 | signal 제거 | `unsafe_signal_removed` |
| 알 수 없는 text reading kind | reading 제거 | `unknown_text_reading_kind_removed` |
| text reading 역할 불일치 | reading 제거 | `text_reading_role_mismatch` |
| text reading 문자·길이 위반 | reading 제거 | `unsafe_text_reading_removed` |
| 중복 text reading | 후속 reading 제거 | `duplicate_text_reading_removed` |
| 관찰 identity 번호 형식 위반 | `observedProductNumber=null` | `unsafe_identity_number_removed` |
| 관찰 identity 이름 형식 위반 | `observedProductName=null` | `unsafe_identity_name_removed` |
| 제거된 signal을 참조하는 reference match | match 제거 | `reference_match_removed` |

정책 위반 자유 문장은 raw v1에 존재하지 않으므로 sanitizer 대상이 아니다. raw v1 Schema에 알 수 없는 narrative 필드가 들어오면 strict object 구조 위반으로 처리한다.

identity 후보의 정제 규칙은 구현자가 임의로 정하지 않도록 다음으로 고정한다.

- `observedProductNumber`: `null` 또는 앞뒤 공백을 제거한 1~40자의 Unicode 문자·ASCII 숫자·내부 공백·`-`, `#`
- `observedProductName`: `null` 또는 앞뒤 공백을 제거한 1~120자의 제어문자·줄바꿈 없는 Unicode 문자열
- 형식 위반은 observation 전체 실패가 아니라 해당 값만 `null`로 만들고 위 diagnostic을 기록한다.
- 두 값이 모두 `null`이 되면 서버 identity status는 `unclear`이다.

## 8. Grounding 및 signal 정제 절차

Gemini가 반환한 model-candidate signal은 원래 배열 순서대로 다음 절차를 거친다.

1. code가 Registry에 있는지 확인한다.
2. Registry의 `origin`이 `model_candidate`인지 확인한다. `server_derived`이면 해당 signal을 제거한다.
3. observation의 `evidenceKey`가 `allowedEvidenceKeys`에 있는지 확인한다.
4. severity가 `allowedSeverities`에 있는지 확인한다.
5. `grounding.observedValueRequired`와 문자열 안전 규칙을 검사한다.
6. region과 nullable 문자열을 정규화한다.
7. raw `expectedValue`가 non-null이면 값을 폐기하고 `null`로 만든다.
8. `referenceIds`를 요청의 공식 reference ID 또는 reviewed case ID와 대조한다.
9. 보존된 model-candidate signal만 raw reference match와 후속 status 입력에 전달한다.

Sanitizer는 `product_metadata` 또는 `cross_image` grounding을 검사하거나 mismatch signal을 생성하지 않는다. 이 책임은 정규화된 text reading을 입력받는 별도 server-derived signal 계산기에 있다.

### 8.1 Server-derived signal 계산

Server-derived 계산기는 sanitizer와 text reading 정규화가 끝난 뒤, identity·recapture·status 계산 전에 실행하는 순수 함수이다. Registry의 `origin="server_derived"` definition만 순회하며 code별 조건을 별도 상수나 `switch`로 복제하지 않는다.

#### `jan_mismatch`

입력:

- evidence role이 `barcode` 또는 `boxBack`
- sanitized `jan_code`
- `completeness="complete"`
- request `product.janCode`

생성 조건:

```text
request janCode 존재
AND complete JAN reading 존재
AND Registry 규칙으로 정규화한 두 값이 다름
```

생성 결과:

```text
severity: clear
observedValue: sanitized JAN reading
expectedValue: request product JAN
referenceIds: []
modelScore: null
```

metadata가 없거나 값이 같으면 생성하지 않는다.

#### `product_number_mismatch`

입력:

- Registry가 허용한 evidence role
- sanitized `product_number`
- `completeness="complete"`
- request `product.nendoroidNumber`

생성 조건:

```text
request nendoroidNumber 존재
AND complete product number reading 존재
AND Registry 규칙으로 정규화한 두 값이 다름
```

생성 결과:

```text
severity: clear
observedValue: sanitized product number reading
expectedValue: request product number
referenceIds: []
modelScore: null
```

metadata가 없거나 값이 같으면 생성하지 않는다.

#### `cross_image_barcode_conflict`

입력:

- 서로 다른 요청 이미지에 연결된 complete `jan_code` reading 최소 2개

생성 조건:

```text
서로 다른 이미지의 정규화 JAN 값이 다름
```

생성 결과:

```text
severity: clear
observedValue: null
expectedValue: null
referenceIds: []
modelScore: null
```

비교한 JAN 원문은 narrative, diagnostic 또는 사용자 응답에 자동 출력하지 않는다. complete reading이 두 개 미만이거나 값이 모두 같으면 생성하지 않는다.

## 9. 서버 계산 필드

### 9.1 Identity status

모델은 관찰한 번호와 이름만 반환한다. 서버는 요청 제품 metadata와 sanitized reading을 사용해 `IdentityCheckStatus`를 계산한다.

```text
관찰 번호 또는 이름이 없거나 partial/불명확
→ unclear

완전한 관찰 번호·이름 중 하나 이상이 요청 metadata와 명시적으로 충돌
→ mismatch

완전한 관찰값이 하나 이상 요청 metadata와 일치하고 충돌값이 없음
→ match
```

문자 비교 normalization 규칙은 Text Reading Registry의 metadata 비교 규칙을 사용한다. `mismatch`는 사진 속 물건이 가품이라는 뜻이 아니라 선택 제품과 사진의 identity 충돌을 뜻한다.

### 9.2 Recapture needed

모델은 `recaptureNeeded`를 반환하지 않는다. 서버는 visual quality와 role task fitness를 구분해 계산한다.

Visual quality 조건은 다음과 같다.

- `quality.readable=false`
- `issues`에 `blur`, `glare`, `too_dark`, `overexposed`, `cropped`, `low_resolution`, `obstructed`, `wrong_view` 중 하나가 있음

Role task fitness는 현재 `barcode`에만 적용한다.

```text
evidenceKey=barcode
AND Registry normalization 이후 서로 다른 complete jan_code 값이 정확히 하나가 아님
→ recaptureNeeded=true
```

따라서 JAN reading 없음, partial reading만 존재, 서로 다른 complete JAN 후보가 둘 이상인 경우에는 일반 화질이 읽을 수 있어도 재촬영이 필요하다. 같은 정규화 값이 반복된 경우에는 하나로 본다. 유일한 complete JAN이 metadata와 불일치하더라도 role task는 수행됐으므로 이 조건만으로 재촬영하지 않고, mismatch signal과 status 정책이 처리한다.

다른 사진 역할에는 아직 task-fitness 규칙을 적용하지 않는다. `issues=["none"]`, `readable=true`이고 적용되는 task-fitness 실패도 없으면 `false`이다. model-candidate 또는 server-derived 신호, identity mismatch, OCR 문자열 내용이나 정가품 가능성만으로 재촬영을 요구하지 않는다.

### 9.3 Observation status 입력과 우선순위

status 계산에는 다음 값만 사용한다.

- sanitizer가 보존한 model-candidate signal
- 서버 계산기가 생성한 server-derived signal
- 서버가 계산한 identity status
- 역할 규칙을 통과한 `textIntegrity`
- `quality.readable`
- 서버가 계산한 `recaptureNeeded`

제거된 signal, 모델이 제안한 status, raw 점수와 raw narrative는 입력으로 사용하지 않는다.

우선순위는 `concern → unclear → match`로 고정한다.

```text
보존된 severity=clear signal 존재
또는 서버 identity status=mismatch
또는 문자 적용 역할에서 textIntegrity=garbled
→ concern

위 concern 조건이 없고,
quality.readable=false
또는 recaptureNeeded=true
또는 textIntegrity=unclear
또는 identity status=unclear이면서 역할의 핵심 identity 확인이 필요한 경우
→ unclear

그 외
→ match
```

추가 불변조건:

- `match`는 정품 인증, 공식 기준 일치 또는 genuine을 의미하지 않는다.
- `weak` 또는 `info` signal만으로 `concern`을 만들지 않는다.
- raw v1 직접 관찰 signal은 `clear`를 허용하지 않으므로 단독으로 concern 입력이 되지 않는다.
- server-derived signal은 계산 조건이 충족된 경우에만 존재하므로 grounding이 없는 비교 후보가 status에 영향을 주지 않는다.
- quality 문제만으로 concern을 만들지 않는다.
- concern과 unclear 조건이 동시에 있으면 concern을 우선하되 narrative에서 판독 제한을 함께 알린다.

구현된 순수 함수:

```ts
deriveObservationStatusDecisions(
  payload: AIModelObservationPayload,
  derivedSignals: readonly ServerDerivedSignalsForImage[],
  identityDecisions: readonly ObservationIdentityDecision[],
  recaptureDecisions: readonly ObservationRecaptureDecision[],
): ObservationStatusDecision[]
```

세 관계 배열은 payload 이미지와 정확히 1:1이어야 하며 입력 순서와 무관하게 `imageId`로 연결한다. 중복·누락·알 수 없는 ID가 있으면 사용자 값을 포함하지 않는 고정 내부 오류로 실패한다. 문자 적용 역할과 identity 핵심 역할은 provider-neutral Registry에서 정의하며 완성 응답 validator와 status policy가 문자 적용 역할을 공유한다.

## 10. 서버 Narrative Composer

Composer는 모델 문장을 다듬지 않고 구조화 값에서 새 문장을 만드는 deterministic 변환기이다.

### 10.1 Title

| status | 고정 title |
|---|---|
| `match` | `명확한 위험 신호가 관찰되지 않음` |
| `concern` | `추가 확인이 필요한 특징이 관찰됨` |
| `unclear` | `현재 사진으로는 충분히 확인하기 어려움` |

### 10.2 Visible evidence와 reason

입력은 다음으로 제한한다.

- quality issue의 서버 표시 이름
- Registry에 등록되고 sanitizer가 보존한 model-candidate signal code
- 서버 계산기가 생성한 server-derived signal code
- 사용자 표시가 허용된 sanitized text reading
- 서버가 계산한 identity status
- 역할 규칙을 통과한 `textIntegrity`
- 요청에 실제 포함되고 signal에 연결된 reference

모델 자유 문장을 복사하지 않는다. `observedValue`, `expectedValue`, text reading은 내부 정책 입력이며 기본적으로 원문 전체를 표시하지 않는다. 표시가 허용된 reading도 길이 제한과 중립 템플릿을 적용한다.

Reason 기본 문구:

```text
match
→ 이 사진에서 정책상 명확한 위험 신호를 확인하지 못했습니다.
  이는 정품 인증을 의미하지 않습니다.

concern
→ 사진에서 추가 확인이 필요한 구조화 신호가 확인됐습니다.
  최종 정가품 결론은 서버 판정 정책에서 별도로 결정합니다.

unclear
→ 현재 사진의 품질 또는 판독 정보가 부족해 이 역할을 충분히 확인하기 어렵습니다.
```

### 10.3 User action

```text
recaptureNeeded=true
→ evidenceKey별 고정 재촬영 안내

보존된 clear signal 존재
→ 추가 근거 사진 또는 전문가 확인 권고

status=match이고 보존된 model-candidate info/weak signal 존재
→ 다른 사진이나 신뢰할 수 있는 참조와 함께 확인하라는 중립 안내

그 외
→ null
```

역할별 예:

- `barcode`: 숫자 전체가 프레임 안에 들어오도록 반사를 피해서 촬영
- `baseMark`: 각인 면과 카메라를 평행하게 두고 초점을 맞춰 촬영
- `boxBack`: 작은 경고문을 읽을 수 있도록 수직으로 가까이 촬영
- `facePaint`: 눈·입·머리카락 경계에 초점을 맞춘 근접 사진

`match + info/weak signal`에서도 title은 명확한 위험 신호가 없다는 의미를 유지하고, visible evidence는 추가 검토 후보가 있음을 알리며, reason은 정품 인증이 아님을 명시한다. 후보 signal만으로 `concern`을 만들지 않는다. `observedValue`의 실제 문자열은 narrative에 삽입하지 않는다.

## 11. 안전한 값 처리와 diagnostic

### 11.1 보존·제거 정책

- 구조와 요청 연결 오류는 payload 전체를 실패시킨다.
- Registry 밖의 signal과 text reading은 해당 항목만 제거한다.
- model-candidate signal의 non-null `expectedValue`는 폐기하고 `null`로 만든다.
- Gemini가 생성한 server-derived signal은 제거한다. sanitizer가 비교 grounding을 검사하거나 severity를 downgrade하지 않는다.
- server-derived signal은 서버 계산 조건을 만족할 때만 새로 생성한다.
- server-derived signal의 `observedValue`와 `expectedValue`는 내부 정책 입력이며 사용자에게 직접 노출하지 않는다.
- 완성 `AIObservationResponseDto.signals[].observedValue`에는 정제된 실제 관찰 문자열이 남을 수 있다. 이 DTO는 백엔드 내부 관찰 계약이며 프론트엔드에 그대로 반환하지 않는다.
- 향후 `AnalysisReportDto` 또는 presentation mapper가 사용자 공개 필드를 선택하고 `observedValue` 공개 여부를 정책으로 결정한다.
- title, visibleEvidence, reason과 userAction은 서버가 새로 만든다.
- 원시 모델 문장과 payload는 로그·결과·사용자 응답에 저장하지 않는다.

### 11.2 Diagnostic

recoverable issue는 기존 안전 diagnostic 규칙과 같이 `path`, `code`만 기록한다.

- 원시 값, validation message, signal code의 미등록 실제 문자열을 포함하지 않는다.
- API key, Base64, 사진 경로, asset reference, HTTP body와 candidate text를 포함하지 않는다.
- 제거된 항목은 status와 composer 입력에 남지 않는다.

새 raw v1 필드를 안전 diagnostic path로 표현할 수 있도록 기존 safe-path allowlist에 다음 경로 segment를 후속 validator 단계에서 등록해야 한다.

```text
identity
textReadings
kind
completeness
```

기존 허용 segment인 `observations`, 숫자 배열 index, `signals`, `signalCode`, `quality` 등과 조합된 정상 DTO path만 보존한다. 이 목록 등록은 Registry 타입 구현 자체가 아니라 후속 diagnostic sanitizer 변경 범위이며, 누락된 상태로 validator를 연결해서는 안 된다.

## 12. Reference Match 처리

raw `AIModelReferenceMatch`에는 자유 `reason`을 두지 않는다.

```ts
type AIModelReferenceMatch = {
  caseId: string;
  similarity: ReferenceSimilarity;
  imageIds: string[];
  signalCodes: ModelCandidateSignalCode[];
};
```

Sanitizer는 다음을 모두 만족하는 match만 보존한다.

- `caseId`가 요청의 reviewed case에 존재
- 모든 `imageIds`가 요청과 sanitized observations에 존재
- 모든 `signalCodes`가 지정한 이미지의 **보존된 model-candidate signal**에 존재
- 같은 `caseId` match 중복 없음

알 수 없는 code, server-derived code 또는 sanitizer에서 제거된 model-candidate code로 연결이 깨지면 match도 제거하고 `reference_match_removed`를 기록한다. 완성 `AIReferenceMatch.reason`은 case metadata와 Registry의 서버 표시 문구로 composer가 생성한다.

Server-derived signal은 raw reference match 대상이 아니다. 서버 계산 signal과 reviewed case의 연결이 필요해지면 향후 서버 reference 정책이 별도 grounding 규칙에 따라 생성한다. 모델이 `jan_mismatch` 같은 서버 계산 결과를 reviewed case와 임의로 연결할 수 없다.

## 13. 파일별 변경 범위

| 파일 | 현재 책임 | 변경 후 책임 | 변경 필요 여부 | 호환성 위험 |
|---|---|---|---|---|
| `app/api/analyze/providers/ai-observation-payload.ts` | 완성 observation 타입 재사용 | 구형 compatibility 타입으로 전환 기간 유지 | 후속 | 중간 |
| 새 `ai-model-observation-payload.ts` | 없음 | raw v1 타입, Signal/Text Registry 타입과 값 정의 | 필요 | 낮음: 병렬 추가 |
| 새 `ai-model-observation-registry.ts` | 없음 | origin-aware Signal Registry와 Text Reading Registry 단일 원천 | 필요 | 낮음 |
| `ai-observation-payload-validator.ts` | 완성 응답 validator scaffold 재사용 | 구형 compatibility validator로 유지 후 제거 | 후속 | 높음 |
| 새 `ai-model-observation-payload-validator.ts` | 없음 | fatal 구조 검증과 sanitized result 조립 | 후속 | 중간 |
| 새 `model-observation-sanitizer.ts` | 없음 | model-candidate recoverable 제거·null 처리·diagnostic | 후속 | 중간 |
| `server-derived-observation-signals.ts` | sanitized reading과 요청 metadata로 3개 clear signal 계산 | 동일 책임의 독립 순수 정책 함수 | 구현 완료 | 낮음: 기존 흐름 미연결 |
| `ai-observation-response.ts` | 완성 안전 DTO | 서버 composer 출력 계약 유지 | 변경 불필요 | 낮음 |
| `ai-observation-response-validator.ts` | 완성 DTO 최종 검증 | 최종 방어선 유지 | 원칙적으로 불필요 | 낮음 |
| `gemini-observation-schema.ts` | 완성 observation/narrative 요구 | raw v1 Registry 기반 동적 Schema | 후속 필요 | 높음 |
| `gemini-prompt.ts` | observation과 narrative 동시 요청 | quality·identity 후보·reading·signal만 요청 | prompt-3에서 필요 | 높음 |
| `gemini-ai-provider.ts` | raw를 완성 DTO에 가까운 형태로 조립 | validate → sanitize → derive signals → identity/recapture/status → compose → final validate | 후속 필요 | 높음 |
| `observation-identity-policy.ts` | reason 없는 identity 결정 | sanitized 번호·JAN·이름과 파생 signal·OCR 모호성으로 identity status 계산 | 구현 완료 | 낮음: 기존 흐름 미연결 |
| `observation-recapture-policy.ts` | visual quality 및 barcode task-fitness recapture 결정 | readable·quality issues와 유일한 complete JAN 존재 여부로 recaptureNeeded 계산 | 구현 완료 | 낮음: 기존 흐름 미연결 |
| 새 `observation-status-policy.ts` | 없음 | deterministic status 계산 | 후속 필요 | 중간 |
| 새 `observation-narrative-composer.ts` | 없음 | 서버 고정 템플릿 narrative 생성 | 후속 필요 | 중간 |
| 관련 Registry 테스트 | 없음 | code 중복·역할·severity·grounding 불변조건 | 다음 단계 필요 | 낮음 |
| payload/sanitizer/policy/composer/Adapter 테스트 | 현재 구형 계약 검증 | 단계별 fatal·recoverable·결정적 출력 검증 | 후속 필요 | 중간 |
| Provider·Gemini README | 현재 계약과 평가 상태 | raw v1 책임과 전환 상태 기록 | 각 구현 단계에서 필요 | 낮음 |

## 14. 구현 순서

1. **Origin-aware Signal Registry 추가**
2. **Text Reading Registry 추가**
3. **Model-only raw 타입 추가**
4. **Registry 불변조건 테스트**
5. **fatal structural validator 추가**
   - 객체·enum·좌표·이미지 1:1·reference 연결
6. **recoverable sanitizer 추가**
   - unknown/server-derived/role/severity 제거, model-candidate expected null
7. **server-derived signal 계산기 추가**
   - JAN·제품 번호 mismatch와 cross-image barcode conflict 계산
8. **identity·recapture·status 정책 추가**
9. **deterministic narrative composer 추가**
10. **Gemini Schema와 prompt-3를 raw v1 기준으로 변경**
11. **Gemini Adapter 조립 흐름 전환**
12. **단위·계약 테스트 통과 후 별도 파일로 실사진 prompt-3 평가**

Fatal validator와 sanitizer 사이의 결과 조립에는 기존에 확정한 `RawPayloadValidationResult`를 사용한다.

기존 Fake Provider와 완성 응답 계약 테스트는 유지한다. 기존 route는 신규 Provider를 사용하지 않으므로 이 전환 동안 서비스 흐름은 변하지 않는다.

## 15. 단계별 테스트 기준

### Registry

- code와 kind 중복 없음
- 정확히 4개의 `model_candidate`
- 정확히 3개의 `server_derived`
- `ModelCandidateSignalCode`와 raw signal code union에 server-derived code가 없음
- Gemini raw Schema의 signal enum에 정확히 4개의 model-candidate code만 존재
- 모든 `allowedEvidenceKeys`가 `EvidenceKey`
- `allowedSeverities`가 비어 있지 않고 공통 enum 값만 포함
- model-candidate severity에 `clear`가 없음
- server-derived severity는 정확히 `clear`
- model-candidate grounding은 정확히 `direct_observation`
- server-derived grounding은 `product_metadata` 또는 `cross_image`
- grounding variant가 필요한 `readingKind`, `productField`, completeness와 이미지 수를 모두 제공
- 잘못된 origin·grounding·severity 조합을 만들 수 없음
- `cross_image_barcode_conflict`는 두 이미지의 complete JAN reading이 다를 때만 서버가 생성
- initial code 목록과 kind 목록이 정확히 고정됨
- `other`, visible fact, raw status, raw recapture와 raw modelScore가 타입에 없음

### Fatal validator

- 요청 이미지 1:1 대응
- image ID·evidenceKey 불일치
- 객체·배열·enum·좌표 타입 오류
- 요청에 없는 reference/case/image ID
- 원래 배열 index를 보존하는 issue path

### Recoverable sanitizer

- model-candidate signal의 `expectedValue`는 null 처리되고 severity 유지
- Gemini가 server-derived code를 반환하면 제거하고 `server_derived_signal_from_model_removed`
- 알 수 없는 signal 제거 및 code 원문 비노출
- 역할·severity 불일치 signal 제거
- text reading 역할·문자·길이·중복 처리
- 제거된 signal을 참조하는 match 제거
- raw reference match의 code union에 server-derived code가 없음
- diagnostic에는 path·code만 포함

### Server-derived signal policy

- `jan_mismatch`의 metadata·complete reading·불일치 조건
- `product_number_mismatch`의 metadata·complete reading·불일치 조건
- `cross_image_barcode_conflict`의 서로 다른 이미지·complete JAN·불일치 조건
- 일치하는 값, partial reading 또는 metadata 부재 시 signal을 생성하지 않음
- 생성 signal은 severity `clear`, `referenceIds=[]`, `modelScore=null`
- cross-image signal의 `observedValue`와 `expectedValue`는 모두 `null`

### Server policy

- identity status를 observed 후보와 product metadata로 계산
- visual quality와 barcode role task fitness에서 recaptureNeeded 계산
- clear, identity mismatch, garbled → concern
- unreadable, recapture, 필요한 unclear → unclear
- info/weak만 존재 → match 또는 quality 조건에 따른 unclear
- concern 우선순위

### Signal assembler

- payload 이미지와 server-derived 결과의 `imageId` 1:1 관계 검사
- model-candidate와 server-derived code의 origin 경계 검사
- `MODEL_SIGNAL_DEFINITIONS` 선언 순서로 완성 signal 정렬
- 동일 model-candidate code는 첫 region·observedValue를 대표로 사용
- 동일 model-candidate 후보 중 `weak`가 하나라도 있으면 severity를 `weak`로 병합
- reference ID는 최초 등장 순서를 유지하면서 중복 제거
- model-candidate의 `expectedValue`와 Gemini `modelScore`는 `null`
- server-derived 객체·region·reference 배열도 새 값으로 복사
- server-derived 동일 code 중복과 미등록 code는 고정된 안전 내부 오류
- reference match와 narrative는 이 단계에서 조립하지 않음

### Composer와 Adapter

- 모델 문장을 입력으로 받지 않는 deterministic composer 구현 완료
- status별 고정 title
- 역할별 재촬영 안내
- identity status별 고정 reason
- 구조화 근거 문장은 Registry 순서와 최대 3개 제한 적용
- 실제 OCR·signal observed/expected·상품·참조 값 비노출
- 공식 reference 없는 official comparison 생성 불가
- `janCode=null`인 JAN 일치·불일치 문장 생성 불가
- Gemini signal `modelScore=null`
- modelExecution은 Adapter가 부착
- 최종 `validateAIObservationResponse()` 통과
- 원시 payload·폐기 값·민감정보 비노출

### AI image observation assembler

- payload, signal, identity, recapture, status와 narrative 결과를 `imageId`로 결합
- 다섯 관계 배열 각각의 중복·누락·알 수 없는 ID를 고정된 안전 오류로 차단
- payload 순서로 모든 이미지의 `AIImageObservation`을 정확히 하나씩 생성
- `readable`, quality issues와 `textIntegrity`는 sanitized payload에서 복사
- `recaptureNeeded`, identity, status는 각 서버 정책 결과를 사용
- signals와 narrative는 assembler·composer 결과를 수정하지 않고 깊게 복사
- quality, issues, identityCheck, signal·region·referenceIds와 narrative를 모두 새 객체·배열로 생성
- text reading, raw identity, diagnostic, ambiguity와 보고서 필드는 출력하지 않음
- match·clear concern·mismatch concern·garbled concern·recapture unclear의 완성 응답 validator 호환 확인

### AI reference match assembler

- sanitized model reference match 순서를 유지하면서 완성 `AIReferenceMatch[]` 생성
- payload 이미지와 완성 observation의 정확한 1:1 관계 검사
- match가 선택한 이미지 중 하나 이상의 같은 signal code가 case ID를 직접 참조하는지 재확인
- model-candidate Registry code만 허용하고 server-derived·미등록 code를 고정 오류로 차단
- 빈 image/signal 배열, match 내부 중복과 동일 case match 중복을 내부 configuration 오류로 처리
- `high`, `medium`, `low`별 고정 reason만 사용
- reason에 case ID, image ID, signal code, observed value, 확률 또는 confidence를 삽입하지 않음
- 결과 배열, match 객체, image ID와 signal code 배열을 새로 생성
- high·medium·low, 다중 이미지 직접 연결과 빈 match의 완성 응답 validator 호환 확인

## 16. raw v1 확정 사항과 후속 정책

### raw v1에서 확정된 사항

- 모델은 final status, identity status, recaptureNeeded, narrative와 modelScore를 생성하지 않는다.
- raw v1에는 `visibleFacts`와 범용 `other` text reading이 없다.
- 초기 Signal Registry는 7개 code로 고정한다.
- 그중 4개만 Gemini가 생성할 수 있는 `model_candidate`이고, 3개는 서버 전용 `server_derived`이다.
- 초기 Text Reading Registry는 5개 kind로 고정한다.
- model-candidate signal은 expected grounding 실패로 severity를 낮추지 않는다.
- raw v1의 직접 관찰 신호는 비교 기준 없는 concern을 막기 위해 `clear`를 허용하지 않는다.
- server-derived signal은 모델 후보를 강등해 만드는 것이 아니라 서버가 조건 충족 시 새로 생성한다.
- `cross_image_barcode_conflict`는 `expectedValue` 없이 서로 다른 이미지의 complete JAN reading으로 서버가 계산한다.
- 알 수 없는 signal은 해당 signal만 제거한다.
- status는 보존된 signal과 서버 계산 값만으로 `concern → unclear → match` 순서로 계산한다.

### 구현을 막지 않는 후속 운영 정책

다음은 raw v1 타입·Registry 구현의 선행 결정이 아니며 후속 단계에서 합의한다.

- composer 문구의 다국어 처리 위치
- recoverable diagnostic의 장기 저장 여부와 집계 기간
- 운영 metric 및 alert threshold
- 공식 reference/reviewed case 기반 signal code 확장 목록
- calibrated CNN의 `modelScore` 정의와 보정 기준
- visible fact Registry를 별도 버전에 도입할 승인 조건

## 17. 다음 구현 단계의 정확한 범위

위 구현 순서의 **1~7단계: Registry, model-only raw 타입, fatal structural validator, recoverable sanitizer, server-derived signal 계산기, identity·recapture·status 정책, signal assembler, narrative composer, AI image observation assembler와 AI reference match assembler**가 완료되었다.

포함:

- 새 `ai-model-observation-payload.ts`
- 새 `ai-model-observation-registry.ts` 또는 프로젝트 관례에 맞춘 동등한 파일 구성
- `AIModelObservationPayload`
- `AIModelImageObservation`
- `AIModelObservationSignal`
- `AIModelTextReading`
- `AIModelReferenceMatch`
- `SignalOrigin`, `SignalDefinition`
- `ModelCandidateSignalGrounding`, `ServerDerivedSignalGrounding`
- `ModelSignalCode`, `ModelCandidateSignalCode`, `ServerDerivedSignalCode`
- 초기 Signal Registry 7개 code
- 초기 Text Reading Registry 5개 kind와 제약 metadata
- 값 배열에서 파생한 union type
- Registry 중복·공통 enum·origin·역할·severity·grounding 불변조건 테스트
- raw signal과 raw reference match에 server-derived code가 포함되지 않는 계약 테스트
- raw 타입에서 status, identity status, recaptureNeeded, narrative, visibleFacts와 modelScore가 제외됐는지 확인하는 타입/소스 계약 테스트
- fatal structural validator와 중간 structural candidate 타입
- recoverable sanitizer와 안전 diagnostic
- Sanitizer와 계산기가 함께 사용하는 text reading normalization
- `jan_mismatch`, `product_number_mismatch`, `cross_image_barcode_conflict`의 결정적 계산
- 이미지별 독립 중간 결과와 계산기 단위 테스트

제외:

- narrative composer
- 기존 `AIObservationPayload` 제거 또는 마이그레이션
- Gemini Schema 변경
- prompt-3 작성 또는 prompt version 변경
- Gemini Adapter 연결
- 실제 Gemini 호출
- route·프론트엔드·DB·R2 변경
- 최종 verdict 정책

다음 독립 구현 범위는 완성 observations와 reference matches에 서버 실행 metadata를 결합하고 최종 validator를 적용하는 `AIObservationResponseDto` assembler이다. Gemini Schema·prompt-3·Adapter 연결은 그 이후 별도로 진행한다.

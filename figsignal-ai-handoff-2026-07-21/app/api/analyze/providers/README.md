# AI Provider 계층

## 목적

`AIProvider`는 검증된 `AIAnalysisRequestDto`를 Provider 중립 방식으로 실행하고 `AIObservationResponseDto`를 반환하는 내부 경계이다. Gemini, 다른 외부 모델 또는 테스트용 Fake가 같은 호출 계약을 사용하므로 호출자가 특정 SDK·HTTP 형식에 결합되지 않는다.

```text
외부 요청
→ 백엔드 입력 검증
→ DTO mapper (미구현)
→ validateAIAnalysisRequest
→ AIProvider.analyze
→ deterministic AIObservationResponseDto assembler
→ validateAIObservationResponse
→ 서버 판정 정책 (미구현)
```

현재 구현된 범위는 `AIProvider` 인터페이스, 공통 Provider 오류, 결정적인 기본 관찰을 만드는 `FakeAIProvider`, `AssetResolver` 계약, 모델 원시 `AIObservationPayload`와 validator, provider-neutral raw v1 orchestration, 두 Gemini Adapter, 실제 REST 경계인 `FetchGeminiTransport`와 로컬 평가 CLI의 병렬 pipeline 선택이다. DTO mapper, 프로덕션 Asset resolver, 운영 composition root, 서버 판정 정책, `AnalysisReportDto`, 기존 route 연결은 아직 구현하지 않았다.

Gemini Adapter의 동적 structured-output Schema는 Gemini가 지원하는 JSON Schema 부분집합만 사용한다. Schema는 생성 형식을 유도하는 1차 방어선이고, 비어 있지 않은 문자열·배열 중복·normalized region의 양수 조건과 객체 간 관계는 runtime validator가 최종 보장한다. 구현된 수동 live smoke로 선택 모델의 `oneOf` 등 동적 Schema 호환성을 별도로 확인해야 한다.

서버 narrative 분리를 위한 model-only raw v1 타입과 origin-aware Signal Registry, Text Reading Registry가 병렬 계약으로 구현되었다. `unknown` 모델 값을 중간 타입으로 복원하는 fatal structural validator, recoverable sanitizer, deterministic server-derived signal 계산기, reason 없는 observation identity policy, visual quality와 제한적인 role task fitness를 구분하는 recapture policy, deterministic observation status policy, 완성 `AIObservationSignal[]`을 만드는 signal assembler, deterministic narrative composer, 완성 `AIImageObservation[]`·`AIReferenceMatch[]`·`AIObservationResponseDto` assembler도 구현되었다. `orchestrateAIObservationResponse()`는 JSON parsing이 끝난 provider-neutral payload에 이 순수 계층을 정해진 순서로 적용하고 최종 validator의 정규화 결과를 반환한다. Recoverable issue는 성공 결과의 별도 안전 metadata로만 반환하며 DTO에는 넣지 않는다.

현재 role task fitness는 `barcode`에만 적용한다. 일반 화질이 읽을 수 있어도 Registry normalization 이후 유일한 complete `jan_code` reading이 없으면 재촬영이 필요하다. reading 없음, partial만 존재, 서로 다른 complete 후보가 둘 이상인 경우가 여기에 포함된다. 유일한 complete JAN이 metadata와 불일치하는 경우는 재촬영 문제가 아니라 server-derived concern 정책으로 처리한다. 다른 사진 역할에는 실사진 근거가 쌓이기 전까지 task-fitness 규칙을 확장하지 않는다.

`match`이면서 보존된 model-candidate `info` 또는 `weak` signal이 있으면 status를 올리지 않되, 다른 사진이나 신뢰할 수 있는 참조와 함께 확인하라는 고정 `userAction`을 제공한다. 모델의 실제 `observedValue`는 이 문장에 복사하지 않는다.

기존 `GeminiAIProvider`는 구형 `AIObservationPayload` pipeline을 계속 사용한다. 병렬 `GeminiModelObservationAIProvider`는 Schema v3·Prompt-3·raw v1 Orchestrator를 연결한다. 로컬 평가 CLI에서만 `--pipeline legacy | raw-v1`로 명시적으로 선택할 수 있으며 기본값은 기존 `legacy`이다. 신규 Provider는 route와 운영 composition root에는 연결하지 않았으므로 기존 서비스 동작은 바뀌지 않는다.

## 입력과 출력

```ts
interface AIProvider {
  analyze(request: AIAnalysisRequestDto): Promise<AIObservationResponseDto>;
}
```

Provider는 이미 생성되고 검증된 요청 DTO만 소비한다. 프론트엔드 요청 파싱, 파일 크기·개수 검증, DB 저장, HTTP 응답 생성, 사용자 보고서 작성 또는 최종 verdict 결정은 Provider 책임이 아니다. 외부·legacy `parts → accessories` 정규화도 향후 DTO mapper의 책임이며 Provider는 내부 표준 `accessories`만 본다.

`AIObservationResponseDto`는 백엔드 내부 관찰 계약이다. `signals[].observedValue`에는 모델에서 정제된 실제 관찰 문자열이 남을 수 있으므로 이 DTO를 프론트엔드에 그대로 반환하지 않는다. 향후 `AnalysisReportDto` 또는 presentation mapper가 사용자 공개 필드를 선택하고 `observedValue` 공개 여부를 서버 정책으로 결정한다.

호출자 또는 향후 orchestration service가 Provider 호출 전에 `validateAIAnalysisRequest`를 실행하고, 호출 후 `validateAIObservationResponse(response, request)`를 실행한다. Provider 구현은 요청 validator를 반복 호출하거나 자신이 만든 응답을 자동 승인하지 않는다.

## Asset resolver와 Adapter 경계

`AssetReference`는 `{ type: "internalReference", referenceId }` 형태의 불투명 저장소 참조이고 이미지 바이트 자체가 아니다. `AssetResolver.resolve()`는 이를 다음처럼 저장소와 무관한 메모리 입력으로 바꾼다.

```ts
type ResolvedImageAsset = {
  mimeType: SupportedImageMimeType;
  bytes: Uint8Array;
};
```

`ResolvedImageAsset`에는 파일 경로, R2/S3 URL, 서명 URL, 원본 파일명, 사용자·인증 정보 또는 Base64를 넣지 않는다. resolver가 저장 위치와 접근 방식을 숨기므로 Provider별 코드는 내부 저장소 구조에 결합되지 않는다. Base64 등 Provider 전용 인코딩은 resolver가 아니라 `GeminiAIProvider` Adapter의 책임이다.

현재 구현은 인터페이스와 안전한 오류 계약뿐이다. 테스트 내부 stub은 네트워크·파일시스템 없이 계약을 검증하지만 프로덕션 R2 resolver는 아직 미구현이다. resolver를 Provider 호출 직전에 둘지 Adapter 내부 경계에 둘지도 아직 미합의이다. Fake는 이미지 바이트를 읽지 않으며 resolver를 사용하지 않는다.

Asset 오류는 `not_found`, `access_denied`, `unsupported_mime`, `empty_asset`, `too_large`, `internal_error`를 구분한다. `AssetResolutionError.cause`는 디버깅용 non-enumerable 값이며 HTTP 응답으로 직접 직렬화하지 않는다. HTTP status와 외부 오류 변환은 상위 계층 책임이다.

## 모델 원시 payload와 완성 응답

모델이 생성하는 정규화 대상은 다음 두 필드뿐이다.

```ts
type AIObservationPayload = {
  observations: AIImageObservation[];
  referenceMatches: AIReferenceMatch[];
};
```

`analysisId`, `contractVersion`, `modelExecution`은 모델 payload에서 허용하지 않는다. verdict, confidence, 정가품 확률, summary, evidence completeness와 사용자용 최종 disclaimer도 허용하지 않는다. 향후 Adapter가 요청과 실제 실행 정보로 서버 필드를 부착한다.

```text
unknown 모델 JSON
→ validateAIObservationPayload(raw, request)
→ observations + referenceMatches
→ Adapter가 request.analysisId, 실제 modelExecution, request.contractVersion 부착
→ validateAIObservationResponse(response, request)
```

원시 payload validator는 최상위 객체를 `observations`, `referenceMatches`로 strict하게 제한한다. 내부 observation·reference 관계 검증은 완성 응답 validator를 유효한 서버 메타데이터 scaffold와 함께 호출해 재사용한다. 따라서 요청 이미지 1:1 대응, 문자열 정규화, status·quality·identity·text integrity·signal·narrative, reference 3자 연결과 issue path 규칙은 하나의 기존 규칙 엔진을 따른다. scaffold 값은 검증 과정에만 사용되고 성공 payload 결과에는 포함되지 않는다.

향후 Adapter 조립 형태는 다음과 같으며 이번 단계에서는 Adapter 자체를 구현하지 않는다.

```ts
const payloadResult = validateAIObservationPayload(rawModelJson, request);
if (!payloadResult.success) {
  throw new AIProviderError(
    "invalid_response",
    "Provider returned an invalid observation payload.",
  );
}

const response: AIObservationResponseDto = {
  analysisId: request.analysisId,
  ...payloadResult.data,
  modelExecution: actualExecutionMetadata,
  contractVersion: request.contractVersion,
};
```

## FakeAIProvider

Fake는 네트워크나 API 키 없이 요청 이미지마다 정확히 하나의 observation을 요청 순서대로 만든다. 기본 관찰은 `match`, 읽기 가능, 품질 issue `none`, 빈 signals와 reference matches를 사용한다. Fake가 실제 상품 정체성을 판독하지 않으므로 `identityCheck.status`는 `unclear`이고 관찰 가능한 번호·이름은 `null`이다.

문자 적용 역할인 `boxFront`, `boxBack`, `barcode`, `baseMark`, `purchaseProof`에는 `coherent`를 사용한다. 비적용 역할인 `facePaint`, `figureFull`, `accessories`에는 `not_applicable`을 사용한다. narrative는 테스트 관찰임을 밝히며 정품 인증·보증, 가품 확정 또는 최종 판정을 흉내 내지 않는다.

`completedAt`은 생성자에서 고정 문자열 또는 clock으로 주입할 수 있다. 고정값이 있으면 우선 사용한다. Fake는 기존 validator와 중복되는 datetime parser를 구현하지 않으므로 잘못된 값도 일단 응답에 담고, 호출자의 `validateAIObservationResponse`가 `invalid_datetime`으로 거부한다.

## Provider 오류와 HTTP 오류

`AIProviderError`는 다음 내부 실패 코드와 안전한 내부 메시지를 제공한다.

- `not_configured`
- `authentication_failed`
- `rate_limited`
- `timeout`
- `unavailable`
- `invalid_response`
- `internal_error`

오류는 선택적인 `cause`를 보존하지만 이를 메시지에 자동 포함하지 않고 enumerable 필드로 노출하지 않는다. `cause`에는 SDK 오류나 원시 응답이 있을 수 있으므로 사용자 응답으로 직접 직렬화해서는 안 된다. Provider 오류를 HTTP status·외부 오류 코드로 변환하고 재시도 가능 여부를 결정하는 것은 향후 orchestration·HTTP 계층의 책임이다.

Provider 오류는 선택적인 내부 diagnostic으로 다음 실패 경계를 구분할 수 있다. `request_submission`은 upstream이 Adapter가 만든 요청을 거부해 `internal_error`가 된 경우에도 사용할 수 있다.

```ts
type AIProviderDiagnosticStage =
  | "request_submission"
  | "response_parsing"
  | "payload_validation"
  | "response_validation";
```

diagnostic은 로컬 평가와 내부 관측성 전용이다. `cause`와 마찬가지로 non-enumerable이며 일반 `JSON.stringify(error)`나 사용자 API 응답에 자동 포함되지 않는다. validation 실패 issue는 `message`와 실제 값을 버리고 정제된 `path`, `code`만 최대 20개 보존한다. 동일한 path·code는 중복 제거하며 알려진 DTO 필드와 숫자 배열 인덱스가 아닌 경로 부분은 안전한 부모 경로 또는 `$`로 축약한다. code도 제한된 lowercase snake-case 형식만 허용한다.

원시 Provider 응답, 모델 문장, HTTP body, API 키, Base64, asset 참조와 stack은 diagnostic에 저장하지 않는다. diagnostic이 없는 오류도 기존 code·안전 메시지·non-enumerable cause 처리 방식으로 정상 동작한다. 운영 route나 외부 HTTP 오류에 diagnostic을 연결하는 것은 현재 범위가 아니다.

## 현재 미구현 항목

- DTO mapper와 `parts → accessories` 실제 변환
- 프로덕션 Asset resolver와 R2 연결
- 운영 API 키·모델 주입
- orchestration service
- 서버 최종 판정 정책
- `AnalysisReportDto`
- 기존 `/api/analyze` route 연결

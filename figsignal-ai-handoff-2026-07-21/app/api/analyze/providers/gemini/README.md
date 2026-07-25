# GeminiAIProvider Adapter

## 역할과 현재 상태

`GeminiAIProvider`는 검증된 `AIAnalysisRequestDto`를 Gemini용 텍스트·이미지 parts와 동적 JSON Schema로 변환하고, transport 응답을 observation-only 계약으로 검증한 뒤 완성된 `AIObservationResponseDto`로 조립한다.

```text
AIAnalysisRequestDto
→ AssetResolver
→ Gemini 요청 조립
→ GeminiTransport
→ candidate text 추출·JSON 파싱
→ validateAIObservationPayload
→ 서버 실행 metadata 부착
→ validateAIObservationResponse
→ AIObservationResponseDto
```

Adapter, 실제 REST 호출용 `FetchGeminiTransport`와 단위 테스트는 구현됐지만 기존 `/api/analyze` route에는 연결하지 않았다. 프로덕션 R2 resolver, DTO mapper, orchestration service, 서버 판정 정책과 `AnalysisReportDto`는 아직 미구현이다.

Model-only raw v1용 `gemini-model-observation-schema.ts`와
`gemini-model-observation-prompt.ts`도 병렬로 구현되어 있다. 새 Schema v3와
Prompt-3는 아직 `GeminiAIProvider`에서 import하지 않으므로 현재 Adapter 실행
경로에는 영향이 없다.

병렬 `GeminiModelObservationAIProvider`도 구현되어 있다. 이 Provider는
Prompt-3 context, Schema v3, 기존 JSON parser와 provider-neutral raw v1
Orchestrator를 연결한다. 기존 `GeminiAIProvider`와 route는 변경하지 않았고,
로컬 실사진 평가 CLI에서만 명시적인 `--pipeline raw-v1` 선택지로 연결되어
있다. 신규 Provider는 아직 운영 composition root에 연결하지 않았다.

```text
Legacy Gemini Provider
- 기존 완성 observation Schema와 Prompt-2 경로 유지
- 기존 테스트·평가 경로 유지

Gemini Model Observation Provider v3
- Schema v3
- Prompt-3 전용 label-free context
- raw v1 Orchestrator
- 병렬 구현 완료
- 로컬 평가 CLI에서 opt-in 선택 가능
- route와 운영 composition root에는 미연결
```

## Transport 분리

`GeminiTransport.generate()`는 model, system instruction, user content parts, generation config와 timeout 실행 경계를 받는다. Adapter는 API 키, Cloudflare env 또는 HTTP `Response`를 공개 입력으로 받지 않는다.

`FetchGeminiTransport`는 API 키와 선택적인 `fetchFn`, endpoint base URL을 생성자에서 받는다. 기본 fetch는 `globalThis.fetch`, 기본 endpoint는 `https://generativelanguage.googleapis.com/v1beta`이며 다음 REST endpoint를 호출한다.

```text
{endpointBaseUrl}/models/{encodedModel}:generateContent
```

모델 입력의 선행 `models/`는 한 번 제거해 `models/models/...` 중복을 막는다. API 키는 URL query나 body가 아니라 `x-goog-api-key` 헤더에만 넣는다. 환경 변수 접근은 transport가 하지 않으며 composition root나 수동 smoke script가 값을 읽어 주입한다.

REST body는 `systemInstruction.parts`, 사용자 role의 `contents[].parts`, `generationConfig`만 포함한다. text와 `inlineData` part 순서는 Adapter가 만든 그대로 유지한다. model, timeout, endpoint와 내부 asset 참조는 body에 포함하지 않는다.

각 호출은 요청의 양수·유한 `timeoutMs`로 `AbortController` timer를 만들고 성공·실패 모두에서 timer를 정리한다. timeout abort는 일반 fetch reject와 구분한다. HTTP와 응답 오류 분류는 다음과 같다.

| 상황 | transport code | Provider code |
|---|---|---|
| API 키 누락 | `not_configured` | `not_configured` |
| 401·403 | `authentication_failed` | `authentication_failed` |
| 429 | `rate_limited` | `rate_limited` |
| 400·404·422 | `invalid_request` | `internal_error` |
| timeout | `timeout` | `timeout` |
| 5xx·그 밖의 non-2xx·fetch reject | `unavailable` | `unavailable` |
| 2xx이지만 JSON이 아님 | `invalid_response` | `invalid_response` |

`invalid_request`는 사용자가 아니라 Adapter가 생성한 REST 요청 또는 모델 설정 문제이므로 현재 Provider에서는 `internal_error`로 취급한다. 재시도는 아직 구현하지 않았다.

Legacy와 v3 Provider는 `gemini-image-utils.ts`의 byte 제한 상수와 런타임
중립 Base64 encoder를 공유한다. 각 Provider의 Schema·prompt·payload 처리
경계는 공유하지 않는다.

## AssetResolver와 이미지 parts

Adapter는 주입된 `AssetResolver`만 사용하며 R2, 파일시스템, URL에 직접 접근하지 않는다. 다음 asset을 모두 resolve한다.

- 사용자 `images[].asset`
- `asset`이 null이 아닌 공식 reference
- reviewed case의 모든 image asset

공식 reference의 `asset=null`은 텍스트 참조로 정상 처리한다. resolve 결과는 MIME과 bytes를 확인한 뒤 Gemini `inlineData`로 변환한다. 각 이미지 바로 앞에는 다음과 같은 텍스트 marker가 들어간다.

```text
[USER_IMAGE]
imageId=...
evidenceKey=...

[OFFICIAL_REFERENCE_IMAGE]
referenceId=...
imageRole=...

[REVIEWED_CASE_IMAGE]
caseId=...
assetId=...
imageRole=...
objectRole=...
```

공식 `referenceId`와 reviewed `caseId`는 신호 연결용 계약 ID라 모델에 제공한다. 저장소를 해석하는 `asset.referenceId`, `sourceUrl`, 내부 경로와 접근 정보는 텍스트에 넣지 않는다.

resolver는 저장소·권한·기본 asset 유효성을 담당하고 Adapter는 Provider 전송 예산을 방어적으로 검사한다.

- 사용자 이미지 개별 최대 6MB
- 사용자 이미지 합계 최대 9MB
- 공식 및 reviewed case 참조 이미지 개별 최대 3MB
- 사용자 resolve MIME은 요청 DTO MIME과 일치해야 함
- bytes는 비어 있지 않은 `Uint8Array`여야 함

하나라도 실패하면 전체 분석을 실패시키며 부분 분석은 하지 않는다.

## Base64 변환

`encodeBytesToBase64()`는 `Buffer`나 `FileReader`에 의존하지 않는 작은 런타임 중립 encoder이다. bytes를 세 바이트 단위로 처리하므로 큰 배열을 함수 인자로 한 번에 spread하지 않는다. 빈 bytes는 `internal_error`로 거부한다. Base64는 DTO나 resolver 결과에 저장하지 않고 Gemini inline part를 조립할 때만 만든다.

## 새 observation 프롬프트

새 system instruction은 legacy verdict 프롬프트와 분리돼 있다. 모델은 사진별 보이는 사실, 품질·재촬영, 제품 identity, 문자 무결성, 구조화 signal, 요청 참조와의 구체적 연결, 안전한 narrative 후보만 만든다.

다음 출력은 금지한다.

- 최종 verdict, 정품 인증·보증, 가품 확정
- 정품·가품 확률과 confidence
- 최종 summary, evidence completeness, 최종 disclaimer
- 요청에 없는 이미지·case·reference ID

`match`는 인증이 아니고 concern에는 clear signal이 필요하다. 품질 문제와 위험 신호를 분리하며, identity mismatch와 `purchaseProof`만으로 가품을 확정하지 않는다. 다른 제품 사례를 현재 제품의 정답처럼 사용하거나 보이지 않는 값을 추측하지 않는다.

제품, 예상 구성품, 공식 관찰과 reviewed case 관찰은 저장소 필드를 제거한 JSON context로 제공한다. `sourceUrl`과 `asset.referenceId`는 제외한다.

### 병렬 raw v1 Schema v3와 Prompt-3

`buildGeminiModelObservationSchema()`는 서버가 최종 값을 계산하는 raw v1
전용 생성 형식이다. 모델에는 quality, 관찰된 제품 번호·이름,
`textIntegrity`, Registry 기반 `textReadings`, model-candidate signal과 직접
연결된 reviewed case match 후보만 요청한다. 다음 서버 소유 필드는 Schema에
존재하지 않는다.

- observation status와 `recaptureNeeded`
- identity status·reason
- narrative와 reference match reason
- `modelScore`, `modelExecution`
- verdict, confidence, probability, summary

Text Reading Registry와 Signal Registry를 사용해 사진 역할별 kind, signal code,
severity enum을 좁힌다. Server-derived signal은 Schema에 포함하지 않으며
`expectedValue`는 `null`만 허용한다. `none` 배타성, 중복, 문자열 안전성,
region의 양수·경계 조건과 직접 reference 연결은 runtime structural
validator와 sanitizer가 최종 보장한다.

Prompt-3 버전은 `gemini-model-observation-prompt-3`이다. Prompt-3는 읽히지
않는 문자를 추측하지 않고 `complete`와 `partial`을 구분하며, 모델이 status,
identity 결론, narrative, 재촬영 결정 또는 최종 정가품 결론을 생성하지
않도록 요구한다.

Prompt-3는 legacy context builder를 재사용하지 않는다. 전용 context에는
상품 metadata, 사용자 이미지의 역할·MIME, 공식 참조의 안전한 metadata와
관찰, reviewed case의 ID·제품 ID·관찰·이미지 역할만 포함한다. Reviewed
case의 `label`, `evidenceStrength`, asset과 reference observation의
`objectRole`, 그리고 모든 내부 `AssetReference.referenceId`는 모델 입력
구조에서 제외한다. 관찰에서는 ID, 사진 역할, signal code와 description만
전달한다.

```text
Prompt-3 모델 입력
→ 상품·사진 역할·관찰용 참조 정보만 제공
→ reviewed case의 label/evidenceStrength/objectRole 제외
→ 모델은 구조화 관찰 후보만 생성

서버
→ caseId로 실제 사례 라벨과 증거 등급 조회
→ 최종 정책에서만 사용
```

기존 `gemini-observation-prompt-2`와 완성 observation Schema는 현재 실행
경로를 위해 그대로 유지된다. 기존 live smoke 성공은 기존 Schema의
호환성을 확인한 결과이다. Schema v3는 별도의 Model Observation v3 전용
opt-in smoke로 실제 Gemini 호환성을 확인했지만, 그 결과는 관찰 품질이나
실제 피규어 분석 정확도를 검증한 것이 아니다.

### 병렬 Model Observation Adapter v3

`GeminiModelObservationAIProvider`는 다음 경로를 코드로 연결한다.

```text
AIAnalysisRequestDto
→ AssetResolver
→ Prompt-3 context와 결정적인 이미지 parts
→ 요청별 Schema v3
→ GeminiTransport
→ candidate·finishReason·JSON parser
→ AIModelExecution 부착
→ orchestrateAIObservationResponse
→ AIObservationResponseDto
```

사용자·공식·사례 이미지는 해당 요청 순서대로 resolve한다. Reviewed case
marker에는 `caseId`, `assetId`, `imageRole`만 포함하며 `label`,
`evidenceStrength`, `objectRole`과 내부 asset reference는 넣지 않는다.
Orchestrator가 반환한 recoverable issue는 현재 Provider 공개 응답에서
폐기하며 저장·로그 callback을 추가하지 않았다.

`AIModelExecution.completedAt`은 JSON parsing 성공 직후 Orchestrator 호출
전에 주입된 clock을 정확히 한 번 호출해 만든다. Prompt version은
`GEMINI_MODEL_OBSERVATION_PROMPT_VERSION` 상수만 사용한다.

### 실사진 baseline 의미 안전 보완

첫 실사진 baseline에서 형식상 유효한 응답 안에 `Authentic Packaging` 같은 영어 확정 라벨, 공식 참조 없는 공식 기준 비교, `janCode=null` 상태의 바코드 일치 주장, 참조 없는 `expectedValue`가 나타났다. 따라서 Schema 적합성과 의미 안전은 별개의 방어선으로 다룬다.

프롬프트는 `match`를 “그 사진에서 명확한 concern을 직접 관찰하지 못함”으로 한정하고 `Authentic`, `Genuine`, `Official quality` 같은 제목을 금지한다. 공식 비교는 요청의 공식 참조에 직접 근거해야 하며, barcode는 보이는 숫자만 그대로 기록한다. `janCode=null`이면 일치·불일치를 주장하지 않는다. 작은 문자가 일반적인 경고문처럼 보여도 정확히 읽히지 않으면 `coherent`로 추정하지 않고 `unclear`, 품질 issue와 재촬영 필요성을 검토한다.

runtime validator는 narrative 전 필드와 `identityCheck.reason`의 한국어·영어 확정 표현을 검사한다. 공식 참조 유무, barcode의 JAN metadata와 signal의 `referenceIds`·`expectedValue` 관계도 요청 DTO와 대조한다. `expectedValue`에 사용할 수 있는 metadata는 사진 역할별 allowlist로 제한하며 역할과 무관한 제품 값은 근거가 될 수 없다. 오류 코드는 각각 `forbidden_claim`, `ungrounded_official_comparison`, `ungrounded_barcode_claim`, `ungrounded_expected_value`이다. 현재 전용 OCR DTO 필드는 없으며 판독 문자열은 narrative와 기존 signal 필드에만 기록한다.

현재 observation 프롬프트 버전의 단일 원천은 `GEMINI_OBSERVATION_PROMPT_VERSION`이며 값은 `gemini-observation-prompt-2`이다. Provider가 버전을 추론하지 않고 평가 CLI composition root가 이 상수를 `GeminiAIProvider.promptVersion`에 명시적으로 주입한다. 두 번째 평가부터 완성 응답의 `modelExecution.promptVersion`에는 이 값이 기록된다.

첫 baseline 결과는 당시의 `photo-evaluation-prompt-1` 기록과 기존 결과 파일을 그대로 보존한다. 프롬프트가 달라진 평가는 이전 결과를 덮어쓰지 않고 별도 파일에 저장한다. 두 번째 평가 예정 경로는 다음과 같다. 이번 보완 작업에서는 파일을 생성하지 않는다.

```text
/Users/juhyeon/Documents/2026/figure/figsignal-evaluation/authentic-001/results/gemini-3.1-flash-lite-prompt-2.json
```

## JSON Schema와 runtime validator

동적 Schema의 최상위 필드는 `observations`, `referenceMatches`뿐이다. 공통 enum 배열을 재사용하고 요청별로 다음 값을 제한한다.

- observation의 `imageId`와 그 ID에 대응하는 `evidenceKey`
- signal의 공식 reference ID와 reviewed case ID
- reference match의 case ID와 image ID

Gemini structured output은 JSON Schema 전체가 아니라 일부 키워드만 지원한다. 이 Schema는 모델의 생성 형식을 유도하는 1차 방어선이며, DTO의 최종 유효성을 보증하지 않는다. 현재 호환성을 위해 `minLength`, `uniqueItems`, `exclusiveMinimum`을 사용하지 않는다.

따라서 다음 의미 규칙은 `validateAIObservationPayload()`와 완성 응답 validator가 최종 보장한다.

- `signalCode`, identity reason, narrative와 reference match 문자열은 trim 이후 비어 있지 않아야 한다.
- quality issues, signal reference ID, match image ID와 match signal code는 중복될 수 없다.
- normalized region의 `width`, `height`는 0보다 커야 한다. Gemini Schema에는 지원되는 범위 표현인 `minimum: 0`, `maximum: 1`만 사용하므로 Schema 단계에서 0이 통과할 수 있다.
- 이미지 1:1 대응, concern/clear, 역할별 text integrity, reference match의 `caseId ↔ imageId ↔ signalCode` 관계와 narrative 안전 표현을 검사한다.

즉 Schema가 허용한 payload도 runtime validator에서 거부될 수 있다. `analysisId`, `contractVersion`, `modelExecution`, verdict, confidence와 summary는 Schema에 없다.

선택한 Gemini endpoint와 모델을 대상으로 수동 Schema smoke test가 필요하다. 특히 요청별 동적 `oneOf`를 포함한 현재 Schema 복잡도와 조합 키워드 지원 여부를 실제 모델에서 확인해야 한다.

## 응답 파싱과 조립

파서는 candidate 확인, finish reason 확인, text part 결합, JSON fence 제거, `JSON.parse`, 첫 `{`와 마지막 `}` 사이 fallback 순서로 처리해 `unknown`을 반환한다. 정상 완료는 `finishReason === "STOP"`만 허용한다. candidate·text 누락, `MAX_TOKENS`, `SAFETY`, 기타 값, finish reason 누락·null·비문자열과 JSON 실패는 안전한 `invalid_response`로 변환한다. 원시 finish reason과 모델 text를 오류 메시지에 포함하지 않는다.

payload validator 성공 후 Adapter가 다음 값을 서버 정보로 부착한다.

- `analysisId`: 요청 값
- `contractVersion`: 요청 값
- `modelExecution.provider`: `google`
- model·prompt·knowledge version: 생성자 설정
- `completedAt`: 주입된 clock

모델이 이 필드를 원시 payload에 넣으면 strict validator가 거부한다. 조립된 응답은 `validateAIObservationResponse()`로 한 번 더 방어 검증한다.

## 오류 변환

| 상황 | `AIProviderError.code` |
|---|---|
| model 또는 transport API 키 설정 누락 | `not_configured` |
| transport 인증 실패 | `authentication_failed` |
| transport rate limit | `rate_limited` |
| transport가 생성 요청을 거부함 | `internal_error` + 안전한 `request_submission` diagnostic |
| transport timeout | `timeout` |
| transport 이용 불가 또는 `AssetResolutionError` | `unavailable` |
| transport 성공 응답 JSON·candidate·payload·최종 DTO 오류 | `invalid_response` |
| resolver의 잘못된 MIME·bytes·전송 예산 또는 예상 밖 조립 오류 | `internal_error` |

원인 객체는 non-enumerable `cause`로만 보존한다. API 키, 원시 응답, asset 저장소 주소를 안전한 메시지에 자동 포함하지 않는다.

non-2xx body는 신뢰하지 않고 공개 오류 message나 직렬화 가능한 오류 필드에 복사하지 않는다. 안전한 cause에는 HTTP status만 남긴다. mock fetch 단위 테스트는 endpoint·body·헤더·timeout·오류 매핑과 비밀값 비노출을 실제 네트워크 없이 검증한다.

### 안전한 Provider diagnostic

Gemini Adapter는 원시 payload를 저장하거나 출력하지 않고 실패 경계만 non-enumerable diagnostic으로 기록한다. v3 Adapter의 upstream 요청 거부는 사용자 입력 오류가 아니라 Adapter·Schema 구성 문제이므로 기존처럼 `internal_error`를 사용하되 안전한 `request_submission` stage를 부착한다. Legacy Adapter의 기존 매핑은 변경하지 않는다.

| stage | 의미 |
|---|---|
| `request_submission` | upstream이 생성 요청을 거부함. issue는 `$` / `upstream_request_rejected`로 고정 |
| `response_parsing` | candidate·finish reason·text·JSON parsing 또는 transport 성공 응답 JSON 문제 |
| `payload_validation` | 모델 원시 observation payload가 요청 대조 validator를 통과하지 못함 |
| `response_validation` | Adapter가 `modelExecution`을 부착한 완성 응답이 최종 validator를 통과하지 못함 |

validation diagnostic에는 정제된 `path`, `code`만 들어간다. validation message, 실제 narrative·signal 값, 원시 Gemini JSON과 candidate는 들어가지 않는다. 이 metadata는 내부 관측성과 로컬 평가용이며 사용자 API 응답에는 자동 노출하지 않는다.

### Compact Model Observation Schema v3

초기 Schema v3는 `observations.items.oneOf`에 요청 이미지마다 observation 전체 구조를 복제했다. Compact Schema는 공통 strict observation object를 한 번만 선언하고 요청 범위의 값을 합집합 enum으로 제공한다.

- `imageId`: 요청 image ID 전체
- `evidenceKey`: 요청 evidence role 전체
- `textIntegrity`: 요청 역할에서 가능한 값의 합집합
- `textReadings.kind`, `completeness`: 요청 역할에서 가능한 Registry 값의 합집합
- `signals.signalCode`, `severity`: 요청 역할에서 가능한 model-candidate 정의의 합집합
- `observations.minItems`, `maxItems`: 요청 이미지 수

사진별 `imageId ↔ evidenceKey`, 역할별 reading·signal 조합, severity 관계는 Schema에서 복제하지 않는다. fatal structural validator와 recoverable sanitizer, 이후 Orchestrator 정책 및 최종 response validator가 이 의미 관계를 계속 검증한다. Schema는 Gemini 생성 형식을 안내하는 계층이며 최종 신뢰 경계가 아니다. 모든 object의 `additionalProperties=false`와 Gemini 지원 키워드 제한은 유지한다.

2026-07-25의 첫 5장 raw-v1 실사진 평가는 약 3.14초 후 diagnostic 없는 `internal_error`로 종료됐다. 각 파일과 총합은 기존 Provider byte 제한 이내였으므로 사진 용량 제한은 원인이 아니다. 1장 Schema v3 live smoke는 성공했지만, 이 사실만으로 5장 실패 원인을 Schema 복잡도라고 확정할 수는 없다. Compact Schema는 사진 수에 따른 구조 반복을 제거하는 보수적 호환성 개선이며, 합성 5장과 fake transport를 사용한 오프라인 Adapter 전체 경로로 로컬 요청 생성 성공을 검증한다.

## 수동 live smoke

live smoke는 합성된 메모리 PNG와 최소 요청 DTO를 사용해 실제 `GeminiAIProvider → FetchGeminiTransport → Gemini` 경로 및 최종 응답 validator를 확인한다. 서비스 데이터, 사용자 이미지 또는 R2를 사용하지 않으며 기본 자동 테스트에 포함되지 않는다.

```bash
RUN_GEMINI_LIVE_SMOKE=true \
GEMINI_API_KEY=test-only-replace-with-runtime-secret \
GEMINI_MODEL=explicit-model-name \
node scripts/gemini-live-smoke.mjs
```

`RUN_GEMINI_LIVE_SMOKE=true`가 아니면 네트워크 호출 없이 종료한다. 실행에는 외부 API 호출과 비용이 발생할 수 있다. 키와 모델을 모두 명시해야 하며 출력은 계약 연결용 metadata로 제한된다. 키, Base64, 원시 모델 응답과 전체 narrative는 출력하지 않는다.

### Model Observation Provider v3 전용 live smoke

`scripts/gemini-model-observation-live-smoke.mjs`는 Legacy smoke와 분리된
수동 opt-in 경로이다. 합성 1×1 PNG 한 장과 메모리 `AssetResolver`만 사용해
다음 연결 호환성을 확인한다.

```text
합성 PNG
→ GeminiModelObservationAIProvider
→ Prompt-3
→ Schema v3
→ FetchGeminiTransport
→ Gemini generateContent
→ raw v1 Orchestrator
→ AIObservationResponseDto
→ 최종 validator
```

다음 세 환경변수가 모두 명시돼야 실제 요청을 한 번 실행한다.

```bash
RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE=true \
GEMINI_API_KEY='<local-secret>' \
GEMINI_MODEL='<explicit-model-name>' \
node scripts/gemini-model-observation-live-smoke.mjs
```

`.env.local`에 키와 모델을 안전하게 보관한 경우 다음처럼 값 자체를 명령행에
넣지 않고 실행할 수 있다.

```bash
RUN_GEMINI_MODEL_OBSERVATION_LIVE_SMOKE=true \
node --env-file=.env.local \
  scripts/gemini-model-observation-live-smoke.mjs
```

Opt-in이 없으면 Provider와 fetch transport를 생성하지 않고
`Gemini model observation live smoke skipped.`만 출력한다. 자동 재시도,
모델 fallback, Legacy Provider fallback과 raw response 저장은 없다. 성공
출력은 analysis ID, observation 수, Provider·모델·Prompt·계약 버전으로
제한하고 실패 출력은 안전한 오류 code와 정제된 diagnostic path·code만
포함한다.

현재 상태:

```text
Adapter v3 단위 연결: 확인됨
실제 Gemini Schema v3 호환성: 확인됨
실제 분석 품질: 미검증
```

2026-07-25에 `gemini-3.1-flash-lite`와 합성 1×1 PNG 한 장을 사용한 수동
opt-in smoke가 성공했다. 이 실행은 Prompt-3와 Schema v3를 거쳐 raw v1
Orchestrator가 완성 응답을 조립하고 최종 validator를 통과하는 전체 계약
경로를 확인했다. 사용자 사진, 실제 피규어 데이터, R2와 Legacy Provider는
사용하지 않았으며 이 smoke는 자동 테스트에 포함되지 않는다. 따라서
Adapter 연결 및 Schema 호환성은 확인됐지만 실제 피규어 분석 품질은 여전히
미검증 상태이다.

## 실제 API Smoke Test

### 실행 환경

2026-07-22에 수동 opt-in smoke script로 실제 Gemini `generateContent` endpoint 호출을 확인했다.

- 모델: `gemini-3.1-flash-lite`
- 입력 이미지: 합성 1×1 PNG
- asset 접근: 메모리 `AssetResolver`
- API 키: 로컬 환경변수로만 주입
- 실제 서비스 데이터, 사용자 사진, R2: 사용하지 않음
- 자동 테스트 및 기본 package test: 포함하지 않음

실행 명령의 형태는 다음과 같다. `<local-secret>`은 문서용 자리표시자이며 실제 키가 아니다.

```bash
RUN_GEMINI_LIVE_SMOKE=true \
GEMINI_API_KEY='<local-secret>' \
GEMINI_MODEL='gemini-3.1-flash-lite' \
node scripts/gemini-live-smoke.mjs
```

### 성공한 전체 경로

```text
AIAnalysisRequestDto
→ 메모리 AssetResolver
→ 이미지 bytes 검증
→ Base64 inlineData
→ FetchGeminiTransport
→ Gemini generateContent
→ 동적 responseJsonSchema
→ Gemini 원시 JSON
→ validateAIObservationPayload
→ modelExecution 부착
→ validateAIObservationResponse
→ AIObservationResponseDto
```

### 안전하게 제한된 실행 출력

아래 결과는 합성 smoke test의 연결 metadata이다. `analysisId`는 해당 테스트 실행 ID이며 운영 분석 ID가 아니다. API 키, Base64, 모델 원시 응답, narrative 및 사용자·상품 개인정보는 포함하지 않는다.

```json
{
  "analysisId": "gemini-live-smoke-1784722019464",
  "observationCount": 1,
  "provider": "google",
  "modelName": "gemini-3.1-flash-lite",
  "contractVersion": "live-smoke-contract-1"
}
```

### 확인된 사실

- Gemini 인증과 `generateContent` endpoint 호출이 성공했다.
- 합성 이미지 입력과 Base64 전송이 성공했다.
- `gemini-3.1-flash-lite`가 현재 요청별 동적 `oneOf` Schema를 수용했다.
- structured JSON payload 생성과 `validateAIObservationPayload()` 검증이 성공했다.
- 요청 이미지 한 장에 observation 한 개가 생성됐다.
- Adapter가 `modelExecution.provider="google"`과 실제 모델명을 부착했다.
- 최종 `validateAIObservationResponse()`를 통과했다.
- 요청의 `analysisId`와 `contractVersion`이 최종 응답에 유지됐다.
- 출력에 API 키, Base64 및 모델 원시 응답이 노출되지 않았다.

### 확인하지 않은 사실

이 결과는 연결과 계약 호환성을 확인한 smoke test이며 분석 정확도 평가가 아니다. 다음 항목은 아직 검증하지 않았다.

- 실제 피규어 정가품 분석 정확도
- 실제 박스·바코드·각인·얼굴 판독 품질
- 8개 사진 역할 전체 처리 품질
- 공식 참조 이미지와 reviewed case 비교 품질
- `clear`·`weak` signal 품질
- reference match 정확도
- 재촬영 판단 품질
- 실제 여러 이미지 입력에서의 토큰·지연시간·비용
- `gemini-3-flash-preview`와의 품질 차이
- 운영 R2 `AssetResolver`
- 기존 route 통합

### 상태 결론

```text
Gemini Adapter 연결 및 계약 호환성: 확인됨
실제 분석 품질과 운영 적합성: 아직 미검증
```

## 다음 단계 순서

1. 실제 피규어 사진용 수동 평가 CLI로 평가 데이터 생성
2. 동일 manifest와 사진으로 모델 비교
   - `gemini-3.1-flash-lite`
   - `gemini-3-flash-preview`
3. 운영 `AssetResolver`
4. legacy 백엔드 → `AIAnalysisRequestDto` mapper
5. 서버 판정 정책
6. 기존 route 통합

평가 CLI의 사용법과 안전 경계는 [`docs/gemini-photo-evaluation.md`](../../../../../docs/gemini-photo-evaluation.md)에 정리돼 있다. 이 도구도 기존 route와 연결되지 않으며 명시적으로 opt-in한 로컬 실행에서만 네트워크를 사용한다.

## 남은 통합 작업

- 프로덕션 R2 Asset resolver
- 운영 composition root의 API 키·모델 주입
- legacy `parts → accessories` DTO mapper
- orchestration service와 HTTP 오류 변환
- 서버 최종 판정 정책과 `AnalysisReportDto`
- 기존 route의 단계적 전환·회귀 전략

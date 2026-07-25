# Gemini 실제 사진 관찰 평가 CLI

## 목적과 한계

이 도구는 실제 피규어 사진으로 Gemini observation 결과를 사람이 검토할 평가 데이터를 만드는 로컬 CLI이다. 기존 manifest와 로컬 `AssetResolver`를 재사용하면서 `legacy`와 `raw-v1` Provider 경로를 병렬 지원한다. 기존 DTO, validator, Adapter와 transport를 사용하지만 서비스 route, 프론트엔드, DB 또는 R2에는 연결되지 않는다.

한 번의 성공이나 결과 JSON은 정확도 지표가 아니다. 이것은 반복 가능한 수동 평가의 시작점이며, 다음 단계에서 사진 역할별 정답·관찰 적절성·누락·과잉 우려를 사람이 채점할 평가표가 필요하다.

## 로컬 파일 보호

- 실제 manifest, 사진과 결과는 Git에 커밋하지 않는다.
- 프로젝트 안에서 관리해야 한다면 `.local/gemini-evaluations/`를 사용한다. 이 경로는 `.gitignore`에 포함돼 있다.
- 사진을 프로젝트 안으로 복사할 필요는 없다. manifest에서 외부 절대 경로를 참조할 수 있다.
- API 키는 manifest, CLI 인자 또는 결과에 넣지 않고 로컬 환경변수로만 주입한다.
- 결과에는 파일 경로, 내부 asset reference ID, Base64, 원시 Gemini 응답과 HTTP 헤더가 포함되지 않는다.
- 공식 참조와 reviewed case 이미지는 권리 및 AI 추론 허용 여부를 확인한 로컬 파일만 사용한다. 도구는 `sourceUrl`을 방문하거나 다운로드하지 않는다.

## Manifest 작성

[예제 manifest](../examples/gemini-photo-evaluation-manifest.example.json)를 복사하지 말고 구조 참고용으로 사용한 뒤, 실제 평가는 Git 밖의 별도 manifest로 작성한다.

최상위 필드는 다음과 같다.

| 필드 | 의미 |
|---|---|
| `evaluationId` | 로컬 평가 실행을 구분하는 비어 있지 않은 ID |
| `product` | 기존 `AIProductContext`와 같은 제품 정보 |
| `images` | 사용자 평가 이미지. 최소 1장, 역할별 최대 1장 |
| `officialProductReferences` | 권리 확인된 공식 텍스트·이미지 참조 |
| `reviewedCases` | 분석 제품과 동일한 제품의 검수 사례 |

각 사용자 이미지는 `imageId`, `evidenceKey`, `mimeType`, 절대 `filePath`를 가진다. `requirement`, `AssetReference`, `analysisId`, contract·policy version과 `requestedAt`은 도구가 생성한다. manifest에 API 키, Base64, R2 URL, 사용자 ID, 연락처 또는 판매자 개인정보를 넣지 않는다.

동일한 `evidenceKey`에는 최대 한 장만 허용한다. `purchaseProof`는 개인정보 마스킹 파이프라인이 아직 없으므로 조건 없이 거부한다.

### 공식 참조

공식 참조는 기존 DTO 필드에 `filePath`, `mimeType`을 추가한다. 둘 다 `null`이면 텍스트 관찰만 있는 참조이며 DTO의 `asset`은 `null`이다. 이미지가 있으면 둘 다 제공해야 한다. `sourceUrl`은 기록용일 뿐 자동 다운로드 주소가 아니다.

### Reviewed case

사례 메타데이터는 기존 `ReviewedCase`와 같고 각 asset에 절대 `filePath`와 `mimeType`을 추가한다. 사례 `productId`는 평가 제품과 같아야 한다. 모든 참조 로컬 파일은 사용 전에 권리 검토를 완료해야 한다.

## 파일 검증과 resolver

평가 전용 `LocalEvaluationAssetResolver`만 실제 경로를 안다. DTO에는 `evaluation-local-asset:` prefix의 불투명 ID만 들어간다. resolver는 일반 파일 여부, 존재 여부, 빈 파일과 읽기 오류를 검사하고 JPEG·PNG·WebP는 기본 signature와 manifest MIME의 일치도 확인한다. HEIC·HEIF는 현재 signature 검사를 하지 않으므로 파일 내용 검증이 제한적이다.

resolver는 bytes와 MIME만 반환하며 Base64 변환은 기존 Gemini Adapter가 담당한다. 안전한 오류에는 로컬 경로나 파일 내용이 포함되지 않는다.

## Dry-run

dry-run은 manifest, pipeline, 로컬 파일, signature, 생성된 `AIAnalysisRequestDto`를 검증한다. API 키와 모델이 필요 없고 Provider·transport·네트워크를 사용하지 않으며 결과 파일을 쓰지 않는다. `--output`은 실제 실행과 같은 CLI 형태를 유지하기 위해 필요하지만 dry-run에서는 생성되지 않는다.

```bash
node scripts/evaluate-gemini-photos.mjs \
  --manifest /absolute/path/to/evaluation-manifest.json \
  --output /absolute/path/to/evaluation-result.json \
  --pipeline raw-v1 \
  --dry-run
```

출력에는 `evaluationId`, 선택한 `pipeline`, 이미지 수와 `dryRun=true`만 포함된다. `--pipeline`을 생략하면 호환성을 위해 `legacy`가 선택된다.

## Pipeline 선택

허용값은 `legacy`, `raw-v1` 두 개뿐이며 대소문자 변형이나 별칭은 허용하지 않는다.

| 옵션 | 실행 경로 | 용도 |
|---|---|---|
| `--pipeline legacy` | `GeminiAIProvider` → 기존 Prompt-2·Schema | 기존 평가 재현 |
| `--pipeline raw-v1` | `GeminiModelObservationAIProvider` → Prompt-3·Schema v3 → raw v1 Orchestrator | 서버 결정형 observation 평가 |

같은 사진으로 두 pipeline을 비교할 때는 manifest, 사진 bytes, 모델명, 제품 metadata와 reference 입력을 모두 고정하고 output 파일만 분리한다. raw-v1 경로가 계약 검증을 통과한다는 사실은 실제 분석 품질이 검증됐다는 의미가 아니다.

## 실제 실행

실제 호출은 명시적 opt-in, API 키와 모델이 모두 필요하다.

Legacy:

```bash
RUN_GEMINI_PHOTO_EVAL=true \
GEMINI_API_KEY='<local-secret>' \
GEMINI_MODEL='gemini-3.1-flash-lite' \
node scripts/evaluate-gemini-photos.mjs \
  --manifest /absolute/path/to/evaluation-manifest.json \
  --pipeline legacy \
  --output /absolute/path/to/evaluation-result.json
```

Raw-v1:

```bash
RUN_GEMINI_PHOTO_EVAL=true \
GEMINI_API_KEY='<local-secret>' \
GEMINI_MODEL='gemini-3.1-flash-lite' \
node scripts/evaluate-gemini-photos.mjs \
  --manifest /absolute/path/to/evaluation-manifest.json \
  --pipeline raw-v1 \
  --output /absolute/path/to/gemini-3.1-flash-lite-prompt-3-raw-v1.json
```

실행에는 외부 API 호출과 비용이 발생할 수 있다. 기존 결과 파일은 기본적으로 덮어쓰지 않는다. 의도적으로 교체할 때만 `--overwrite`를 추가한다. output 상위 디렉터리는 미리 만들어야 하며 도구가 임의로 디렉터리를 생성하지 않는다.

정규화된 문자열 경로가 manifest와 같으면 즉시 거부한다. 기존 output이 symbolic link이면 안전을 위해 항상 거부하고, hard link처럼 manifest와 동일한 device·inode를 가리키는 파일도 거부한다. 이 보호는 `--overwrite`로 우회할 수 없다. 안전 오류에는 실제 로컬 경로를 포함하지 않는다.

## 평가 프롬프트 버전과 결과 보존

Legacy 경로는 `GEMINI_OBSERVATION_PROMPT_VERSION`의 `gemini-observation-prompt-2`를 사용한다. Raw-v1 경로는 `GEMINI_MODEL_OBSERVATION_PROMPT_VERSION`의 `gemini-model-observation-prompt-3`를 사용하며 Legacy prompt version을 재사용하지 않는다. 선택값은 평가 CLI composition root가 결정하고, 실제 실행 버전은 완성 응답의 `modelExecution.promptVersion`과 결과 metadata에 기록된다.

첫 baseline 결과와 당시 기록된 `photo-evaluation-prompt-1`은 비교 기준으로 보존한다. 프롬프트가 바뀌면 기존 결과를 `--overwrite`로 교체하지 않고 별도 결과 파일을 사용한다. 두 번째 평가에는 다음 경로를 사용할 예정이다.

```text
/Users/juhyeon/Documents/2026/figure/figsignal-evaluation/authentic-001/results/gemini-3.1-flash-lite-prompt-2.json
```

signal의 `expectedValue`는 해당 사진 역할과 관련된 product metadata 또는 직접 연결된 요청 reference로만 grounding할 수 있다. 예를 들어 barcode는 JAN만, accessories는 등록된 구성품 이름만 metadata 근거로 사용할 수 있으며 역할과 무관한 product metadata는 근거가 아니다.

## 결과 JSON

결과의 `evaluation`에는 평가 ID, pipeline, 모델명, prompt·contract version, 시작·완료 시각, 소요 시간, 이미지·observation 수, 이미지 역할과 참조 개수가 들어간다. 기존 `model` 필드는 호환성을 위해 유지한다. `response`에는 `validateAIObservationResponse()`가 반환한 정규화된 `AIObservationResponseDto`가 들어간다. Provider 원본 객체나 raw-v1 payload, recoverable issue를 저장하지 않으므로 validator가 제거한 문자열 앞뒤 공백도 결과에 반영된다. 저장 전에 manifest의 모든 파일 경로와 내부 asset reference ID, API 키가 결과 어디에도 포함되지 않았는지 재귀 검사한다.

터미널 성공 출력도 평가 ID, pipeline, 모델, prompt·contract version, observation 수, 소요 시간과 output 경로로 제한된다. 실패 출력은 안전한 오류 이름·코드 또는 manifest validation issues만 포함한다.

`AIProviderError`에 안전 diagnostic이 있을 때 평가 CLI만 이를 명시적으로 선택해 stderr에 추가한다.

```json
{
  "error": "AIProviderError",
  "code": "invalid_response",
  "diagnostic": {
    "stage": "payload_validation",
    "issues": [
      {
        "path": "$.observations[0].narrative.title",
        "code": "forbidden_claim"
      }
    ]
  }
}
```

diagnostic은 로컬 평가와 내부 진단 전용이며 사용자 API 응답에 직접 노출하지 않는다. 원시 응답을 저장하지 않고 path·code만으로 parsing, payload validation, 완성 응답 validation 중 실패 위치를 구분한다. validation message, 실제 모델 문장과 필드 값, API 키, Base64, 사진 경로, asset reference 및 stack은 출력하지 않는다. diagnostic이 없는 오류는 기존의 안전한 error·code 출력으로 처리한다.

prompt-2를 다시 실행하기 전에는 path·code 정제, 중복 제거, 개수 제한, non-enumerable 처리와 CLI 민감정보 비노출 단위 테스트가 모두 통과해야 한다.

## 모델 비교 원칙

모델 비교에서는 동일한 manifest와 동일한 사진을 사용해야 한다. 사진 전처리, 참조 자료, 역할 조합과 평가 기준이 달라지면 모델 차이와 입력 차이를 구분할 수 없다. 다음 단계에서는 동일 입력에 대해 `gemini-3.1-flash-lite`와 `gemini-3-flash-preview`를 실행하고 사람이 같은 평가표로 채점해야 한다.

## 테스트 범위와 현재 제한

- 실사진 평가 기능 테스트는 pipeline 선택과 raw-v1 안전 diagnostic 테스트를 포함해 17개이며 통과했다. manifest·resolver·두 pipeline의 dry-run·Provider 선택·정규화 결과 저장·민감정보 차단·일반 output 생성·기존 파일 보호·symbolic link와 hard link 보호를 포함한다. Pipeline validator와 `--help` 표시는 같은 `PHOTO_EVALUATION_PIPELINE_VALUES`를 사용한다.
- 평가 CLI, 두 Gemini Provider, Legacy·Compact Schema, Prompt-3, Orchestrator, 공통 diagnostic과 v3 live smoke 단위 테스트로 구성한 관련 회귀 묶음은 92개이며 통과했다.
- 외부 `typescript` package가 필요한 데이터셋 도구 계열 3개 파일을 제외한 전체 `scripts/*.test.mjs` 회귀는 383개이며 통과했다. 제외한 테스트는 `node_modules` 부재로 실행할 수 없으며 이번 pipeline·Schema 변경의 assertion 실패가 아니다.
- 현재 handoff 폴더에는 `node_modules`가 없다. TypeScript 의존성이 필요한 테스트, 전체 typecheck와 lint는 실행하지 못했으며 Node 내장 test runner로 실행 가능한 지정 묶음만 확인했다.

따라서 저장소 전체 테스트가 실제로 성공하기 전에는 이 문서에서 “전체 테스트 통과”라고 표현하지 않는다.

## 통합 저장소로 병합할 때

현재 handoff 폴더의 `.gitignore`와 `.env.example`을 실제 fignal 저장소로 옮길 때 기존 파일을 덮어쓰지 않는다. 기존 내용에 다음 항목만 병합한다.

```text
.local/gemini-evaluations/
RUN_GEMINI_PHOTO_EVAL=false
```

실제 평가 manifest, 사진, 결과 JSON과 API key는 커밋하지 않는다. 운영 저장소의 기존 ignore 규칙과 환경변수 예시는 그대로 보존해야 한다.

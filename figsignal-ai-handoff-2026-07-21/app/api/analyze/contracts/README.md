# AI 분석 DTO 계약

## 목적

AI 분석 DTO는 데이터베이스 저장 모델과 AI 입출력 계약을 분리한다. DB 구조가 바뀌어도 AI가 받을 데이터의 의미를 안정적으로 유지하고, 반대로 AI 계약이 바뀌더라도 저장 구조 전체가 함께 흔들리지 않게 하기 위함이다.

이 계약은 AI Provider가 Gemini, CNN, OCR 또는 여러 모델을 조합한 하이브리드 방식으로 바뀌어도 유지한다. Provider는 사진별로 관찰 가능한 사실과 상태를 만드는 역할만 맡는다. 정품을 인증하거나 서비스의 최종 판정을 결정하는 주체는 AI가 아니라 서버 판정 정책이다.

## 전체 데이터 흐름

```text
프론트엔드 사진 업로드
→ 백엔드 입력 검증
→ AIAnalysisRequestDto 생성
→ AIProvider 실행
→ AIObservationResponseDto 검증
→ 서버 판정 정책 적용
→ AnalysisReportDto 생성
→ 프론트엔드 결과 표시
```

`common.ts`의 값 배열은 TypeScript union의 원천이며, 향후 런타임 validator도 같은 배열을 사용해야 한다. 타입과 실행 시 검증 규칙을 별도로 복제하지 않는다.

외부 요청에서 받은 문자열을 바로 `EvidenceKey`로 단언하지 않는다. 먼저 `isEvidenceKey`로 검사하고, 검증된 값만 `getImageRequirement`와 DTO 생성에 사용한다. `as EvidenceKey` 타입 단언으로 런타임 검증을 우회하지 않는다.

## 사진 역할

| 구분 | 키 | 사용자 표시 이름 | 분석 목적 |
| --- | --- | --- | --- |
| 필수 | `boxFront` | 박스 정면 | 상품명·번호·로고·창과 전면 인쇄 확인 |
| 필수 | `boxBack` | 박스 뒷면 | 저작권·회사·경고 문구와 후면 구성 확인 |
| 필수 | `barcode` | 바코드 | JAN, 제품번호, 버전 및 인접 표기 확인 |
| 필수 | `baseMark` | 받침대 각인 | 저작권 문자열, 위치, 방향 및 몰드 품질 확인 |
| 필수 | `facePaint` | 얼굴 근접 | 얼굴 식별, 인쇄 정렬, 번짐 및 도색 경계 확인 |
| 추가 | `figureFull` | 본체 전체 | 전체 비율, 조형, 색 분할 및 조립 상태 보완 확인 |
| 추가 | `accessories` | 구성품 | 얼굴·손·소품·지지대 등 구성품과 결합 구조 확인 |
| 추가 | `purchaseProof` | 구매내역 | 상품·판매처·구매 시점의 일관성을 보조적으로 확인 |

필수 사진은 정확히 5종이고 추가 사진은 정확히 3종이다. 추가 사진은 사용자가 선택적으로 제출하며, 누락 자체는 `insufficient_photos`의 직접적인 원인이 아니다. 다만 제출된 추가 사진은 모두 분석 대상이며, 그 사진에서 직접 지목할 수 있는 명확한 위험 신호가 발견되면 서버의 최종 판정에 반영될 수 있다.

`accessories`는 구성품 사진이다. 새로운 계약은 사진 역할에 포괄적인 `parts`를 사용하지 않는다. `mixed_parts`는 정가품 객체 상태이므로 이 규칙과 무관하다. `images`는 서로 다른 역할의 사진을 함께 담는 배열이지만, 한 요청에서 각 `EvidenceKey`에는 최대 한 장만 허용한다. 이 제한은 현재 서비스의 역할별 업로드·저장 정책과 맞춘 계약 결정이다.

기존 프론트엔드·route·사례 데이터·프롬프트의 legacy `parts`는 이번 단계에서 유지한다. 새 AI DTO는 `accessories`만 허용하며 `parts`는 validator에서 계속 거부한다. 향후 백엔드 DTO mapper가 외부 키를 내부 표준으로 다음처럼 정규화해야 하지만, mapper는 아직 구현하지 않는다.

```text
기존 프론트엔드 요청 evidence:parts
→ 기존 백엔드 입력 계층
→ 향후 DTO mapper의 키 정규화: parts → accessories
→ AIAnalysisRequestDto
```

## AIAnalysisRequestDto

`AIAnalysisRequestDto`는 프론트엔드 요청이나 DB 레코드가 아니라, 백엔드가 검증된 자료만 모아 생성하는 Provider 중립 입력 계약이다. 모든 객체는 알 수 없는 필드를 거부하는 엄격한 방식으로 검증한다.

### 최상위 필드

| 필드 | 타입 | 역할 |
| --- | --- | --- |
| `analysisId` | `string` | 백엔드가 생성하는 분석 요청 고유 ID |
| `specimenId` | `string \| null` | 동일한 물리적 피규어의 식별자. 아직 확정되지 않았으면 `null` |
| `product` | `AIProductContext` | 검증 대상 공식 제품 정보 |
| `images` | `AIImageInput[]` | 사용자가 실제 제출한 사진. 최소 한 장 |
| `references` | `AIReferenceContext` | 권리·검수 게이트를 통과한 공식 참조와 검수 사례 |
| `contractVersion` | `string` | 백엔드가 지정하는 요청 DTO 구조 버전 |
| `policyVersion` | `string` | 백엔드가 지정하는 서버 판정 정책 버전 |
| `requestedAt` | `string` | 백엔드가 기록하는 시간대 포함 ISO datetime |

### 제품 필드

| 필드 | 타입 | 역할 |
| --- | --- | --- |
| `productId` | `string` | 공식 카탈로그 제품 식별자 |
| `nendoroidNumber` | `string` | 넨도로이드 제품번호 |
| `name` | `string` | 기준 제품명 |
| `localizedNames` | `{ ko?, en?, ja? }` | 존재하는 언어의 이름만 포함 |
| `characterName` | `string` | 캐릭터 이름 |
| `seriesName` | `string \| null` | 작품명을 확정할 수 없으면 `null` |
| `manufacturer` | `string` | 공식 제조사 |
| `edition` | `string \| null` | 판본을 확정할 수 없으면 `null` |
| `release` | `ProductRelease \| null` | 발매판 자체를 모르면 `null` |
| `janCode` | `string \| null` | JAN을 모르면 `null` |
| `expectedAccessories` | `ExpectedAccessory[]` | 검수된 예상 구성품. 정보가 없으면 빈 배열 |

`ProductRelease.type`은 `initial` 또는 `rerelease`이고, `releasedAt`은 `null`, `YYYY-MM`, `YYYY-MM-DD` 중 하나이다. 기존 카탈로그의 `2019.01` 같은 단일 월은 mapper가 `2019-01`로 정규화할 수 있다. 복수 재판이나 설명 문구에서 특정 판을 확정할 수 없으면 임의로 `initial`을 선택하지 않고 `release=null`로 둔다.

`ExpectedAccessory.quantity`는 `null` 또는 1 이상의 정수이고, `required`는 `boolean | null`이다. 같은 제품 안에서 `accessoryId`는 고유해야 한다.

### 사용자 이미지 필드

| 필드 | 타입 | 역할 |
| --- | --- | --- |
| `imageId` | `string` | 제출 이미지 고유 ID |
| `evidenceKey` | `EvidenceKey` | 사진의 분석 역할 |
| `requirement` | `ImageRequirement` | `evidenceKey`에서 계산되는 필수·추가 구분 |
| `mimeType` | `SupportedImageMimeType` | JPEG, PNG, WEBP, HEIC 또는 HEIF |
| `asset` | `AssetReference` | 실제 이미지 바이트를 찾는 불투명한 내부 참조 |

전체 요청은 서로 다른 역할의 사진을 여러 장 가질 수 있지만 같은 `evidenceKey`는 중복될 수 없다. 역할이 중복되면 두 번째 항목의 `evidenceKey`에 `duplicate_evidence_key` issue를 반환한다. `images`를 배열로 유지하는 이유는 최대 8개 역할을 같은 구조로 처리하고, 선택적으로 제출된 각 사진을 `imageId`로 응답 observation과 연결하며, 이후 사진 입력 타입을 확장할 수 있게 하기 위함이다. 현재 정책은 역할별 최대 한 장이다.

필수 사진 일부 누락은 요청 validator의 거부 사유가 아니다. `getMissingRequiredEvidenceKeys`가 누락 목록을 별도로 계산하며 이후 판정·안내 계층이 사용한다. 추가 사진이 하나도 없는 것은 정상이고, 추가 사진 누락은 누락 필수 목록에도 포함되지 않는다.

`AssetReference`는 `{ type: "internalReference", referenceId }`만 허용한다. Base64, 파일 경로, R2·S3 URL, 서명 URL, 원본 파일명, 세션·인증 정보는 DTO에 포함하지 않는다. `referenceId`는 요청 단위 resolver가 실제 `File` 또는 byte 데이터를 찾기 위한 불투명 식별자이다. `AssetResolver` 인터페이스와 bytes 기반 결과 계약은 구현됐지만 실제 R2 resolver는 미구현이다. `GeminiAIProvider` Adapter는 resolve 결과를 Base64 `inlineData`로 변환하고 `FetchGeminiTransport`는 REST API를 호출하도록 구현됐지만 기존 route 연결은 미구현이다. 기존 route가 이미 새 `AssetReference`나 resolver를 사용한다는 뜻은 아니며 직접 Base64 변환 흐름을 그대로 유지한다.

### DTO 검증과 AI 호출 정책의 경계

```text
DTO validator: 데이터 구조와 객체 관계를 검사
기존 route: 현재 서비스의 AI 호출 최소 사진 정책을 적용
향후 서버 정책: 필수 사진 조합, 비용, UX를 고려해 호출 여부를 결정
```

요청 DTO는 이미지가 최소 한 장이면 구조 검증을 계속할 수 있고 필수 역할 누락 자체를 실패로 만들지 않는다. 기존 route의 “필수 사진 4장 이상” 규칙을 DTO validator에 복제하지 않는다.

### 공식 참조와 검수 사례

| 구조 | 주요 필드 | 역할 |
| --- | --- | --- |
| `AIReferenceContext` | `officialProductReferences`, `reviewedCases` | Provider에 허용된 참조 묶음 |
| `OfficialProductReference` | `referenceId`, `sourceType`, `sourceUrl`, `imageRole`, `edition`, `asset`, `observations` | 제조사·라이선서·공식 유통사 자료 |
| `ReviewedCase` | `caseId`, `productId`, `edition`, `evidenceStrength`, `label`, `observations`, `assets` | 검수된 사례와 근거 강도 |
| `ReferenceObservation` | `referenceObservationId`, `evidenceKey`, `signalCode`, `objectRole`, `description` | 참조에서 검수된 관찰 사실 |
| `ReviewedCaseAsset` | `assetId`, `imageRole`, `objectRole`, `asset` | 사례 이미지와 이미지 속 객체 역할 |

공식 참조의 `sourceUrl`은 HTTP/HTTPS 출처 기록이며 Provider가 방문하거나 다운로드할 입력이 아니다. AI가 읽을 수 있는 이미지는 `asset`으로만 전달한다. 텍스트 관찰만 있는 공식 참조는 `asset=null`일 수 있고, `sourceUrl`이 있다는 이유로 asset을 자동 생성하지 않는다. 비교 이미지에는 `objectRole=comparison`을 사용할 수 있으며 이미지 전체를 무조건 가품으로 라벨링하지 않는다.

`reviewedCases`는 현재 분석 제품의 직접 비교 사례만 담는다. 각 case의 `productId`는 최상위 `product.productId`와 같아야 하며, 다른 제품 사례는 이 배열에 넣지 않는다. 다른 제품 사례를 검사 위치나 이상 유형을 설명하는 범용 지식으로 사용하려면 향후 `inspectionKnowledge` 같은 별도 계약으로 분리해야 한다. 다른 제품의 부품·관절·포장 특징을 현재 제품의 직접 정답처럼 적용해서는 안 된다.

### nullable과 optional

`null`은 필드의 개념은 적용되지만 현재 값을 모르거나 확정하지 못했다는 뜻이다. 빈 문자열은 알 수 없음을 뜻하지 않으며 유효한 값으로 인정하지 않는다. optional은 `localizedNames.ko`, `localizedNames.en`, `localizedNames.ja`처럼 해당 언어 값 자체가 존재하지 않을 수 있는 경우에만 사용한다. 나머지 필드는 구조상 항상 존재하고, 알 수 있는지 여부는 명시된 nullable 타입으로 표현한다.

validator는 비어 있지 않은 문자열의 앞뒤 공백을 제거하고 성공 DTO에는 정규화된 문자열을 반환한다. 문자열 내부의 단어 사이 공백은 유지한다. ID 중복과 reviewed case의 제품 일치도 정규화된 값을 기준으로 검사하며, 공백만 있는 값은 거부한다. `sourceUrl` 역시 앞뒤 공백을 제거한 뒤 HTTP/HTTPS URL인지 검사한다.

### 요청 생성 주체

- 프론트엔드는 `AIAnalysisRequestDto`를 직접 생성하지 않는다.
- 백엔드 매퍼가 검증된 업로드, 공식 제품 정보, 권리 검사를 통과한 참조 자료와 백엔드 생성 메타데이터로 DTO를 만든다.
- `analysisId`, `contractVersion`, `policyVersion`, `requestedAt`은 프론트엔드가 결정한 값을 신뢰하지 않고 백엔드가 생성한다.
- AI Provider는 검증된 DTO를 읽기만 하며 제품, 권리, 계약 또는 정책 정보를 수정하지 않는다.

### 권리 게이트

```text
외부 출처 레코드
→ 권리·AI 추론 허용 여부 검사
→ 허용된 자료만 AssetReference 생성
→ AIAnalysisRequestDto에 포함
```

DTO에는 `rightsStatus`를 넣지 않는다. 참조 `asset`이 존재한다는 것은 DTO mapper보다 앞선 백엔드 권리 게이트를 통과했다는 뜻이다. `unknown_link_only` 또는 `allowAiInference=false`인 자료는 `AssetReference`로 변환하면 안 된다. validator는 `referenceId`가 비어 있지 않은지와 객체 구조만 검사하며 실제 권리 허용 여부는 판단할 수 없다.

### 검증 예시

유효한 최소 요청은 사용자 이미지 한 장만 있어도 된다. 일부 필수 사진이 없어도 validator는 통과하고 누락 목록을 별도로 계산한다.

```json
{
  "analysisId": "analysis-1",
  "specimenId": null,
  "product": {
    "productId": "nendoroid-803",
    "nendoroidNumber": "803",
    "name": "Nendoroid Conan Edogawa",
    "localizedNames": {},
    "characterName": "Conan Edogawa",
    "seriesName": null,
    "manufacturer": "Good Smile Company",
    "edition": null,
    "release": null,
    "janCode": null,
    "expectedAccessories": []
  },
  "images": [{
    "imageId": "image-1",
    "evidenceKey": "boxFront",
    "requirement": "required",
    "mimeType": "image/jpeg",
    "asset": { "type": "internalReference", "referenceId": "upload-asset-1" }
  }],
  "references": { "officialProductReferences": [], "reviewedCases": [] },
  "contractVersion": "2.0",
  "policyVersion": "policy-1",
  "requestedAt": "2026-07-22T09:30:00+09:00"
}
```

추가 사진이 전혀 없어도 위 최소 요청처럼 유효하다. 반면 아래 요청은 ID와 asset 참조가 달라도 같은 `accessories` 역할이 중복되므로 잘못된 입력이다.

```json
{
  "images": [
    { "imageId": "a1", "evidenceKey": "accessories", "requirement": "optional", "mimeType": "image/jpeg", "asset": { "type": "internalReference", "referenceId": "asset-a1" } },
    { "imageId": "a2", "evidenceKey": "accessories", "requirement": "optional", "mimeType": "image/png", "asset": { "type": "internalReference", "referenceId": "asset-a2" } }
  ]
}
```

두 번째 항목에서 다음 issue가 발생한다.

```json
{
  "path": "$.images[1].evidenceKey",
  "code": "duplicate_evidence_key",
  "message": "Only one image is allowed per evidence role."
}
```

다음 부분 입력은 잘못된 예이다. `boxFront`의 계산값은 `required`이고 `parts`는 새 계약의 `EvidenceKey`가 아니다.

```json
{ "evidenceKey": "boxFront", "requirement": "optional" }
```

```json
{ "evidenceKey": "parts", "requirement": "optional" }
```

예를 들어 사진이 `boxFront` 한 장뿐이면 요청 검증은 통과하지만 누락 필수 목록은 `boxBack`, `barcode`, `baseMark`, `facePaint`이다. `figureFull`, `accessories`, `purchaseProof`는 추가 사진이므로 이 목록에 들어가지 않는다.

### validator 반환 형식

`validateAIAnalysisRequest(value)`는 boolean 대신 구조화된 판별 union을 반환한다.

```ts
type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; issues: Array<{ path: string; code: string; message: string }> };
```

성공 시 `data`는 검사 과정에서 새로 구성한 `AIAnalysisRequestDto`이다. 실패 시 원본 입력을 DTO로 단언하지 않으며, 가능한 오류를 `path`, `code`, `message`와 함께 모아 반환한다. 예를 들어 `$.images[0].requirement`의 `requirement_mismatch`는 사진 역할과 필수 여부가 충돌했다는 뜻이다.

배열 일부 항목이 파싱에 실패해도 issue path에는 원래 입력 인덱스를 유지한다. 중복 검사는 유효 항목만 압축한 뒤의 인덱스가 아니라 각 값과 함께 보존한 실제 입력 위치를 사용한다. 따라서 `images[0]`이 잘못되고 `[1]`, `[2]`의 ID가 중복이면 중복 issue는 `$.images[2].imageId`를 가리킨다.

## AIObservationResponseDto

`AIObservationResponseDto`는 AI가 요청 이미지별 관찰을 Provider 중립 구조로 반환하는 계약이다. Gemini, CNN, OCR 또는 하이브리드 Provider가 같은 형태를 사용할 수 있다. 이 DTO는 최종 서비스 판정이 아니며 verdict, 정가품 확률, confidence, 최종 summary, disclaimer와 evidence completeness를 포함하지 않는다. 검증된 관찰을 받은 뒤 서버 판정 정책이 최종 결과를 만들고, 보고서 계층이 사용자 표시 문장으로 변환한다.

### 최상위 필드

| 필드 | 타입 | 역할 |
| --- | --- | --- |
| `analysisId` | `string` | 원래 요청과 응답을 연결하며 요청 값과 같아야 함 |
| `observations` | `AIImageObservation[]` | 입력 이미지마다 정확히 하나인 구조화된 관찰 |
| `referenceMatches` | `AIReferenceMatch[]` | 현재 사진 신호와 요청의 검수 사례가 구체적으로 겹치는 경우 |
| `modelExecution` | `AIModelExecution` | Adapter가 부착하는 실제 Provider·모델·버전·완료 시각 |
| `contractVersion` | `string` | 요청과 같아야 하는 응답 계약 버전 |

### 사진별 observation

| 필드 | 역할 |
| --- | --- |
| `imageId`, `evidenceKey` | 요청 이미지와 역할을 변경 없이 연결 |
| `status` | 사진별 `match`, `concern`, `unclear` 관찰 상태 |
| `quality` | 판독 가능 여부, 품질 문제, 재촬영 필요 여부 |
| `identityCheck` | 선택 제품과 사진 속 제품의 번호·이름 일치 여부 |
| `textIntegrity` | 적용 가능한 사진에서 OCR 실패와 실제 문자열 깨짐을 구분 |
| `signals` | 코드, severity, 좌표, 관찰값, 기대값과 참조를 담은 기계 판독 사실 |
| `narrative` | 관찰을 설명하는 제목·가시 근거·이유·사용자 행동 후보 |

품질 문제가 없으면 `quality.issues=["none"]`만 사용한다. `none`은 다른 품질 문제와 함께 사용할 수 없다. `status=match`는 읽을 수 있는 사진이어야 하고, 재촬영이 필요하면 `narrative.userAction`이 있어야 한다.

`AIObservationResponseDto`는 프론트엔드 보고서가 아니라 백엔드 내부 관찰 계약이다. 특히 `signals[].observedValue`에는 정제된 실제 관찰 문자열이 포함될 수 있으므로 DTO를 사용자에게 그대로 반환하지 않는다. 향후 `AnalysisReportDto` 또는 presentation mapper가 공개 가능한 필드를 선택하고, 관찰 원문 공개 여부를 서버 정책으로 결정한다.

`identityCheck.status=mismatch`는 선택 제품과 입력 사진이 충돌한다는 뜻이며 사진 속 다른 제품 자체가 가품이라는 의미가 아니다. mismatch observation은 `concern`이어야 한다. 식별 정보가 보이지 않는 `unclear`만으로 concern을 만들지 않는다.

문자 검사는 `boxFront`, `boxBack`, `barcode`, `baseMark`, `purchaseProof`에 적용할 수 있고 이 역할들은 `not_applicable`을 사용할 수 없다. `facePaint`, `figureFull`, `accessories`는 `not_applicable`을 사용한다. `garbled`는 명확한 인쇄 이상이므로 concern이어야 하지만, 사진 때문에 읽지 못한 `unclear`나 제한된 이상인 `limited_anomaly`만으로 concern을 강제하지 않는다. `purchaseProof`의 문자 이상은 거래 보조 관찰이며 피규어 가품 확정 정책이 아니다.

### 요청과 응답의 대응

- 요청 이미지마다 observation이 정확히 하나 있어야 하며 순서는 달라도 된다.
- `imageId`로 연결하고 요청의 `evidenceKey`를 변경할 수 없다.
- 업로드하지 않은 imageId를 만들거나 요청 이미지를 누락할 수 없다.
- signal의 `referenceIds`는 요청에 포함된 공식 `referenceId` 또는 reviewed `caseId`만 사용할 수 있다.
- reference match의 `caseId`는 요청의 reviewed case만 사용할 수 있고 공식 reference ID를 대신 사용할 수 없다.
- 요청에 없는 이미지, 사례 또는 참조를 모델이 만들어내면 validator가 거부한다.

Reference match는 요청에 caseId가 존재한다는 사실만으로 성립하지 않는다. 지정된 `imageIds` 중 하나의 동일 `signalCode`가 해당 caseId를 `referenceIds`로 직접 참조해야 한다. validator는 `caseId ↔ imageId ↔ signalCode`의 3자 연결을 확인한다. 공식 reference만 참조한 signal이나 match에 포함되지 않은 다른 이미지에만 존재하는 case 연결은 reviewed case match의 근거로 사용할 수 없다.

### 신호와 narrative 분리

`AIObservationSignal`은 서버가 판독하고 감사할 수 있는 구조화된 사실이다. `NormalizedImageRegion` 좌표는 0부터 1 사이이고 영역이 이미지 경계를 넘을 수 없다. `modelScore`는 모델 내부의 후보 점수일 뿐 사용자용 정가품 확률이나 confidence가 아니다.

`status=concern`에는 severity가 `clear`인 signal이 최소 하나 필요하고, clear signal이 있으면 status도 concern이어야 한다. weak 신호나 modelScore만으로 concern을 만들 수 없다. `narrative`는 사용자 설명에 사용할 문장 후보이다. `정품 인증되었습니다`, `정품을 보증합니다`, `100% 정품입니다`, `가품으로 확정됩니다` 같은 확정형 표현은 거부하지만, `정품 인증이 아닙니다`, `가품 확정을 의미하지 않습니다` 같은 명시적 부정형·면책 문장은 허용한다. 단순 부분 문자열 검색 대신 읽을 수 있는 확정형과 부정형 패턴을 구분하며, 한 문장에 면책 표현이 있어도 별도의 확정 주장이 남아 있으면 거부한다. 이는 최소 안전장치이며 최종 보고서 변환 단계에서도 별도의 표현 검토가 필요하다. 최종 summary와 verdict는 서버가 생성한다.

`AIReferenceMatch`는 일반적인 외형 유사도가 아니라 지정한 사용자 이미지의 실제 signal과 reviewed case 특징이 구체적으로 겹칠 때만 사용한다. match의 imageId는 요청에 존재해야 하고 signalCode는 그 이미지들의 observation에 실제로 존재해야 하며, 그 signal의 `referenceIds`에 match의 caseId가 포함되어야 한다.

### 실사진 baseline 이후 의미 안전 검증

첫 실사진 baseline에서는 DTO 형식은 통과했지만 `Authentic Packaging`, 근거 없는 공식 생산 기준 비교, `janCode=null` 상태의 바코드 일치 주장과 참조 없는 `expectedValue`가 생성됐다. 이 사례는 **형식 검증 통과와 의미 안전 검증 통과가 서로 다르다**는 점을 보여준다. 현재 validator는 다음 관계를 추가로 검사한다.

- `match`는 해당 사진에서 직접 확인되는 명확한 concern이 없다는 뜻일 뿐 정품·genuine·official·verified 또는 제조사 기준 준수를 뜻하지 않는다.
- 한국어 확정 표현뿐 아니라 영어 정품 인증·가품 확정 표현도 narrative 전 필드와 `identityCheck.reason`에서 거부한다. 명시적인 부정형·면책 문장과 로고가 보인다는 객관적 관찰은 허용한다.
- 공식 제품 참조가 없는 요청에서는 공식 포장·생산·제조사 기준 일치나 정품성을 뒷받침한다는 비교 주장을 `ungrounded_official_comparison`으로 거부한다.
- barcode observation에서 `product.janCode=null`이면 expected barcode·공식 JAN·올바른 제품 바코드와의 일치 주장을 `ungrounded_barcode_claim`으로 거부한다.
- signal의 `expectedValue`는 요청에 포함된 참조 ID가 있거나, 해당 역할에서 허용한 명시적 제품 metadata 값과 정확히 같을 때만 허용한다. 역할과 무관한 product metadata는 expectedValue의 근거가 될 수 없다. 근거가 없으면 `expectedValue=null`로 직접 보이는 이상만 기록한다.

| `EvidenceKey` | 참조 없이 `expectedValue` 근거로 허용하는 product metadata |
|---|---|
| `boxFront` | `nendoroidNumber`, `name`, `localizedNames`, `characterName`, `seriesName`, `manufacturer`, `edition` |
| `boxBack` | `boxFront` 허용값과 `janCode` |
| `barcode` | `janCode`만 허용 |
| `baseMark` | `nendoroidNumber`, `manufacturer` |
| `facePaint` | 없음 |
| `figureFull` | 없음 |
| `accessories` | `expectedAccessories[].name`만 허용 |
| `purchaseProof` | 없음 |

`null`, `undefined`와 trim 이후 빈 문자열은 허용값 집합에 들어가지 않는다. 공식 reference 또는 reviewed case ID가 signal의 `referenceIds`에 직접 연결된 경우에는 기존 참조 grounding 규칙을 적용한다.

전용 OCR 결과 필드는 아직 없다. 현재는 판독 가능한 숫자와 문자를 `narrative.visibleEvidence` 및 signal의 `observedValue`에 기록하고, 부분 판독이나 작은 문자·반사·흐림으로 불안정한 판독은 `textIntegrity=unclear`, 품질 issue와 재촬영 안내로 표현한다. OCR 전용 계약과 교차 이미지 문자 비교 정책은 향후 과제이다.

### modelExecution 책임

`modelExecution`은 LLM이 생성하거나 자기 보고한 값을 신뢰하지 않는다. Provider Adapter가 실제 실행 정보와 서버가 선택한 버전을 이용해 작성한다.

```text
모델의 원시 JSON
→ 응답 payload validator
→ Adapter가 modelExecution 부착
→ AIObservationResponseDto 완성
```

`provider`, `modelName`, 선택적인 모델·프롬프트·지식 버전과 timezone이 포함된 `completedAt`은 재현과 감사에 사용한다. API 키, 비용, 토큰과 내부 오류 스택은 포함하지 않는다. 이번 단계의 최종 DTO validator는 Adapter가 부착한 `modelExecution`까지 포함한 완성 객체를 검사한다.

### 응답 검증 예시

다음은 요청의 `image-1/boxFront`에 대응하는 유효한 observation 한 개이다.

```json
{
  "imageId": "image-1",
  "evidenceKey": "boxFront",
  "status": "match",
  "quality": { "readable": true, "issues": ["none"], "recaptureNeeded": false },
  "identityCheck": { "status": "match", "observedProductNumber": null, "observedProductName": null, "reason": "식별 충돌이 보이지 않음" },
  "textIntegrity": "coherent",
  "signals": [],
  "narrative": { "title": "박스 정면 관찰", "visibleEvidence": "제품명이 보임", "reason": "명확한 위험 신호가 보이지 않음", "userAction": null }
}
```

다음은 각각 요청에 없는 이미지, evidenceKey 변경, clear signal 없는 concern, 서로 배타적인 품질 값이므로 잘못된 예이다.

```json
{ "imageId": "not-uploaded" }
```

```json
{ "imageId": "image-1", "evidenceKey": "facePaint" }
```

```json
{ "status": "concern", "signals": [{ "severity": "weak" }] }
```

```json
{ "quality": { "issues": ["none", "blur"] } }
```

요청에 없는 case ID를 쓰는 다음 reference match도 거부된다.

```json
{ "caseId": "invented-case", "imageIds": ["image-1"], "signalCodes": ["missing-logo"] }
```

Adapter가 부착하는 올바른 실행 정보 예시는 다음과 같다.

```json
{
  "provider": "google",
  "modelName": "gemini-model",
  "modelVersion": null,
  "promptVersion": "prompt-v1",
  "knowledgeVersion": null,
  "completedAt": "2026-07-22T09:30:00+09:00"
}
```

## 상태값 의미

### `ObservationStatus`

- `match`: 사진에서 명확한 위험 신호가 확인되지 않음. 정품 인증이나 보증을 뜻하지 않는다.
- `concern`: 사진에서 직접 지목할 수 있는 명확한 비정상 신호가 있음.
- `unclear`: 화질이나 정보 부족 때문에 판단할 수 없음.

### `TextIntegrity`

- `coherent`: 판독 가능한 문구가 문장과 표기로 자연스럽게 성립함.
- `limited_anomaly`: 일부 오탈자나 제한된 문자 이상이 선명하게 관찰됨.
- `garbled`: 무작위 문자, 깨진 문장 등 명확한 문자 무결성 문제가 있음.
- `unclear`: 화질·반사 등으로 문자를 판독할 수 없음.
- `not_applicable`: 해당 사진 역할에 문자 검사가 적용되지 않음.

### `ImageQualityIssue`

- `blur`: 초점이 흐림.
- `glare`: 반사광이 판독을 가림.
- `too_dark`: 지나치게 어두움.
- `overexposed`: 과다 노출로 세부가 사라짐.
- `cropped`: 필요한 부위가 잘림.
- `low_resolution`: 해상도가 부족함.
- `obstructed`: 다른 물체가 필요한 부위를 가림.
- `wrong_view`: 요청한 역할과 다른 구도임.
- `none`: 위 품질 문제가 없음.

### `IdentityCheckStatus`

- `match`: 선택한 상품과 사진 속 상품의 식별 정보가 일치함.
- `mismatch`: 상품명·번호·캐릭터·판본 등에 명확한 충돌이 있음.
- `unclear`: 식별 정보를 읽거나 비교할 수 없음.

### `SignalSeverity`

- `info`: 판정에 직접 영향을 주지 않는 관찰 정보.
- `weak`: 단독으로 확정할 수 없는 약한 신호.
- `clear`: 사진에서 직접 확인되어 판정 정책이 사용할 수 있는 명확한 신호.

### `ObjectRole`

- `authentic`: 정품으로 검수된 객체.
- `counterfeit`: 가품으로 검수된 객체.
- `comparison`: 정품·가품 비교를 담은 객체.
- `uncertain`: 객체 역할을 확정할 수 없음.
- `mixed_parts`: 정품·가품 또는 출처가 다른 파츠가 혼합된 객체.

### `EvidenceStrength`

- `official_confirmed`: 제조사나 권리자의 공식 확인 근거.
- `expert_reviewed`: 향후 전문가 검수 결과를 표현하기 위해 새 계약에서 도입한 근거.
- `side_by_side_author_asserted`: 비교 작성자가 정품·가품 방향을 명시한 나란히 비교 자료.
- `author_asserted`: 작성자가 라벨을 주장했으나 독립 검수가 제한된 기존 자료.
- `community_catalog_asserted`: 커뮤니티 카탈로그가 라벨을 주장한 기존 자료.
- `community_reference`: 정보 참고용 커뮤니티 자료.
- `unreviewed_community_question`: 검수되지 않은 커뮤니티 질문. 확정 라벨 또는 정가품 판정 근거로 사용하지 않는다.

`author_asserted`, `community_catalog_asserted`, `community_reference`, `unreviewed_community_question`은 기존 연구 데이터 호환값이다. `expert_reviewed`는 기존 데이터 호환값이 아니라 향후 전문가 검수 결과를 위한 새 값이다. 호환 가능한 strength라고 해서 자동으로 서버 판정 근거로 사용할 수 있는 것은 아니며, 판정 정책은 허용 가능한 strength를 별도로 제한해야 한다. 특히 `unreviewed_community_question`은 확정 라벨이나 최종 판정 근거로 사용할 수 없다.

### `CaseLabel`

- `authentic`: 정품 사례.
- `counterfeit`: 가품 사례.
- `comparison`: 정품과 가품을 함께 다루는 비교 사례.
- `uncertain`: 검수만으로 라벨을 확정할 수 없는 사례.
- `mixed_parts`: 서로 다른 정가품 상태의 파츠가 섞인 사례.

## 책임 경계

- 프론트엔드: 사용자에게 촬영 역할을 안내하고 선택 사진을 전송한다. 현재 legacy `parts` 요청은 유지하며 내부 AI DTO를 직접 만들지 않는다.
- 백엔드: 인증·크기·MIME·개수·역할·권리·개인정보 규칙을 검증하고 Provider 중립 DTO를 만든다.
- AI Provider: 전달받은 이미지에서 역할별 관찰을 생성한다. 서비스 최종 판정이나 정품 보증을 만들지 않는다.
- 서버 판정 정책: 검증된 관찰, 필수 사진 충족도, 신호 심각도와 근거 강도를 조합해 최종 판정을 결정한다.
- 보고서 변환 계층: 내부 판정 결과를 사용자에게 안전하고 이해 가능한 `AnalysisReportDto`로 변환한다.

## 개인정보와 이미지 권리

AI DTO에는 사용자 ID, 연락처, 판매자 정보, 세션 토큰 또는 내부 스토리지 주소를 넣지 않는다. AI에는 사용 목적과 권리 검사를 통과한 참조 이미지만 전달한다.

`unknown_link_only` 자료는 AI 입력, 다운로드, 캐시, 임베딩 또는 학습에 사용하지 않는다. `sourceUrl`은 출처 기록일 뿐이며, 값이 존재하더라도 AI Provider나 서버가 자동으로 방문하거나 다운로드하지 않는다.

## Provider 단계 구현 상태

이번 단계에서 다음 항목을 구현했다.

- `AIProvider` 인터페이스
- Fake AI Provider

다음 항목은 아직 구현하지 않는다.

- 운영 composition root의 Gemini API 키·모델 주입
- DTO mapper와 프로덕션 Asset resolver
- orchestration service
- 서버 판정 정책
- `AnalysisReportDto`
- 기존 route 연결

`AssetResolver` 인터페이스와 `ResolvedImageAsset` 타입, 모델 원시 `AIObservationPayload` 및 요청과 대조하는 payload validator는 5A 단계에서 구현했다. 원시 payload는 `observations`와 `referenceMatches`만 포함하며 `analysisId`, `contractVersion`, `modelExecution`은 Adapter가 서버 정보로 부착한다. 프로덕션 R2 resolver는 아직 구현하지 않았다.

5B 단계에서는 transport를 주입받는 `GeminiAIProvider`, 새 observation 프롬프트, 동적 원시 payload Schema, candidate JSON parser, Base64 변환과 서버 metadata 조립을 구현했다. 이후 `FetchGeminiTransport`와 opt-in live smoke도 구현했다. 운영 API 키·모델 주입, 프로덕션 R2 resolver와 기존 route 통합은 아직 구현하지 않았다.

기존 `analysis-contract.ts`, 분석 route, 프롬프트와 사례 데이터의 `parts`는 아직 이 계약으로 마이그레이션하지 않는다. 향후 DTO mapper가 외부·legacy `parts`를 내부 AI DTO의 `accessories`로 변환한다. 이번 단계에서는 mapper나 기존 서비스 연결을 구현하지 않는다.

현재 서비스는 legacy Gemini verdict 흐름을 사용한다. 새 `AIObservationResponseDto`는 verdict·확률·confidence·최종 summary가 없는 observation-only 구조로 구현되었으나 서로 연결되지 않고 병존한다. Provider, Adapter와 서버 판정 정책이 완성된 뒤 별도 통합 단계에서 전환한다.

역할별 사진이 최대 한 장이므로 기존 `verificationId + evidenceKey` 및 `verification-reports/{verificationId}/{evidenceKey}.{extension}` 저장 방향과 일치하며 다중 이미지 지원을 위한 DB migration은 필요하지 않다. 다만 `parts → accessories` 전환 시 기존 DB row와 R2 object key 호환은 향후 통합 단계에서 별도로 처리한다. 이번 단계에서는 DB schema, row, R2 key를 변경하거나 마이그레이션하지 않는다.

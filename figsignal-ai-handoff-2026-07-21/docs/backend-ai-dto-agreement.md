# 백엔드–AI DTO 1차 합의서

## 1. 문서 목적과 현재 상태

이 문서는 최종 외부 API 명세가 아니다. AI Provider 구현에 들어가기 전에 백엔드와 AI 계층 사이의 내부 DTO 기준선, 검증 경계, 미합의 사항을 1차로 합의하기 위한 문서이다. 계약의 사실 기준은 README 설명이 아니라 아래 TypeScript 타입, runtime validator, 계약 테스트이다.

- `app/api/analyze/contracts/common.ts`
- `app/api/analyze/contracts/ai-analysis-request.ts`
- `app/api/analyze/contracts/ai-analysis-request-validator.ts`
- `app/api/analyze/contracts/ai-observation-response.ts`
- `app/api/analyze/contracts/ai-observation-response-validator.ts`
- `scripts/ai-contract-common.test.mjs`
- `scripts/ai-analysis-request.test.mjs`
- `scripts/ai-observation-response.test.mjs`

### 완료된 범위

- 공통 타입, 값 배열, 사진 역할과 helper
- `AIAnalysisRequestDto` 및 요청 runtime validator
- `AIObservationResponseDto` 및 요청과 대조하는 응답 runtime validator
- 공통·요청·응답 계약 테스트

### 아직 구현하지 않은 범위

- `AIProvider`, `FakeAIProvider`, Gemini Adapter
- 모델 원시 payload 전용 계약과 validator
- `signalCode` registry
- 서버 최종 판정 정책과 `AnalysisReportDto`
- 기존 `/api/analyze` route 연결
- 프론트엔드·DB 통합
- 기존 `parts`에서 `accessories`로의 데이터 마이그레이션

새 DTO는 현재 `app/api/analyze/route.ts`에서 import하지 않는다. 따라서 현 서비스의 요청 처리, Gemini 호출, 판정 및 응답 형식에는 아직 영향을 주지 않는다.

이 문서는 상태를 다음 네 범주로 구분한다.

| 표기 | 의미 |
|---|---|
| **구현됨** | 현재 TypeScript 타입·validator·테스트로 확인할 수 있는 계약 |
| **설계 원칙** | 향후 구현이 지켜야 하지만 그 실행 계층이 아직 연결되지 않은 원칙 |
| **미구현** | 목표 구조는 정해졌으나 코드나 서비스 연결이 아직 없는 항목 |
| **미합의** | 구현 전에 백엔드와 운영 방식·소유권·제한값을 결정해야 하는 항목 |

Asset resolver, 실제 권리 게이트 연결, Provider와 Adapter, 모델 원시 payload 전용 계약·validator, `signalCode` registry, 서버 최종 판정 정책, `AnalysisReportDto`는 모두 **미구현**이다. 이들 항목의 구체적 운영 방식은 별도로 **미합의**일 수 있다.

## 2. 전체 데이터 흐름과 책임 경계

```mermaid
flowchart LR
  FE["프론트엔드 업로드"] --> BE["백엔드 입력·권리 검증"]
  BE --> MAP["백엔드 DTO mapper<br/>미구현"]
  MAP --> REQ["AIAnalysisRequestDto"]
  REQ --> RESOLVER["Asset resolver<br/>미구현·방식 미합의"]
  RESOLVER --> PROVIDER["Provider / 모델 실행<br/>미구현"]
  PROVIDER --> RAW["모델 원시 payload<br/>전용 계약 미구현"]
  RAW --> RAWVALID["원시 payload 검증<br/>미구현"]
  RAWVALID --> ADAPTER["Adapter가 modelExecution 부착<br/>미구현"]
  ADAPTER --> RES["완성된 AIObservationResponseDto 검증<br/>validator 구현됨"]
  RES --> POLICY["서버 최종 판정 정책<br/>미구현"]
  POLICY --> REPORT["AnalysisReportDto<br/>미구현"]
  REPORT --> UI["프론트엔드 보고서"]
```

`AIAnalysisRequestDto.asset`의 `AssetReference`를 모델에 그대로 전달하는 것이 아니다. Provider 실행 전에 백엔드 Asset resolver가 `referenceId`를 권한 있는 실제 이미지 입력으로 해석해야 한다는 것이 **설계 원칙**이다. resolver의 위치, 바이트·스트림·제한 URL 중 어떤 형태를 Provider에 전달할지, 만료와 정리 방식은 **미합의**이며 resolver 자체도 현재 **미구현**이다. 입력·권리 검증과 DTO mapper 역시 새 계약 기준으로 기존 route에 아직 연결되지 않았다.

| 계층 | 책임 | 하지 않는 일 |
|---|---|---|
| 프론트엔드 | 사용자 사진과 상품 선택 정보를 외부 API 형식으로 전달 | 내부 AI DTO 생성, `contractVersion`·정책 정보 결정 |
| 백엔드 입력·권리 계층 (**새 계약 연결 미구현**) | 사용자 입력, 상품, MIME·크기·개수, 접근 권한, 참조 이미지 권리를 검증 | 권리 미확인 URL을 곧바로 AI asset으로 변환 |
| 백엔드 DTO mapper (**미구현**) | 검증된 데이터로 `AIAnalysisRequestDto` 생성, 내부 식별자와 버전·시각 부착 | 프론트엔드 입력을 타입 단언만으로 통과 |
| AI Provider (**미구현**) | DTO에 포함된 사진별 관찰 후보를 생성 | 정품 인증, 가품 확정, 최종 verdict 생성 |
| 응답 validator (**구현됨**) | 완성된 응답을 요청 DTO와 대조하고 구조·관계 불변조건 검증 | 원시 payload 전용 검증, 최종 서비스 판정 결정 |
| 서버 판정 정책 (**미구현**) | 검증된 관찰과 사진 충족도·정책을 결합해 최종 판정 결정 | 모델의 verdict를 신뢰하거나 전달 |
| 보고서 계층 (**미구현**) | 사용자 표시용 요약, 안내, 면책 문구 구성 | 모델 원문이나 내부 오류를 그대로 노출 |

## 3. 사진 역할

| requirement | `evidenceKey` | 사용자 표시명 | 분석 목적 |
|---|---|---|---|
| `required` | `boxFront` | 박스 정면 | 상품명·번호·로고·전면 인쇄와 제품 정체성 확인 |
| `required` | `boxBack` | 박스 뒷면 | 제조·유통 표기, 경고문, 인쇄 정합성 확인 |
| `required` | `barcode` | 바코드 | JAN 코드와 포장 식별 정보 확인 |
| `required` | `baseMark` | 받침대 각인 | 저작권·제조 각인과 성형 상태 확인 |
| `required` | `facePaint` | 얼굴 근접 | 얼굴 조형, 눈·입·피부 도색 품질 확인 |
| `optional` | `figureFull` | 본체 전체 | 전체 조형, 비율, 도색 및 관절 상태 보조 확인 |
| `optional` | `accessories` | 구성품 | 구성품 종류·수량·형상과 누락 여부 보조 확인 |
| `optional` | `purchaseProof` | 구매내역 | 거래 경로와 구매 정보의 일관성 보조 확인 |

`images`는 서로 다른 역할의 사진을 담는 배열이지만, 한 요청에서 같은 `evidenceKey`에는 최대 한 장만 허용한다. 역할이 중복되면 두 번째 항목을 요청 validator가 거부한다. 배열은 최대 8개 역할을 같은 구조로 처리하고, 역할별 선택 제출을 지원하며, 각 `imageId`로 응답 observation과 연결하기 위해 유지한다. 필수 사진이 일부 없더라도 요청 validator 자체는 실패하지 않는다. 누락된 필수 역할만 `getMissingRequiredEvidenceKeys(images)`로 별도 계산한다. 추가 사진 누락은 정상이고 `insufficient_photos`의 직접적인 원인이 아니며, 제출된 추가 사진은 분석 대상이다. `purchaseProof`는 거래 일관성의 보조 근거일 뿐 피규어의 정가품을 직접 확정하지 않는다.

새 계약은 사진 역할로 `parts`를 사용하지 않고 `accessories`를 사용한다. 기존 프론트엔드 요청의 `evidence:parts`, 기존 route·사례 데이터·프롬프트의 `parts`는 이번 단계에서 변경하지 않는다. 향후 백엔드 DTO mapper가 외부·legacy `parts`를 내부 표준 `accessories`로 변환하며, mapper는 아직 미구현이다. `ObjectRole`과 `CaseLabel`의 `mixed_parts`는 정가품 상태값이므로 사진 역할의 legacy `parts`와 별개이다.

```text
기존 프론트엔드 요청 evidence:parts
→ 기존 백엔드 입력 계층
→ 향후 DTO mapper에서 parts → accessories 정규화
→ AIAnalysisRequestDto
```

## 4. `AIAnalysisRequestDto` 전체 계약

### 4.1 `AIAnalysisRequestDto`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `analysisId` | `string` | 필수, non-null | 백엔드 | 분석 요청 ID. 공백 제거 후 비어 있으면 거부 |
| `specimenId` | `string \| null` | 필수, nullable | 백엔드 | 동일 물리 피규어 ID. 아직 식별하지 못하면 `null` |
| `product` | `AIProductContext` | 필수 | 백엔드 mapper | 검증 대상 공식 제품 문맥 |
| `images` | `AIImageInput[]` | 필수, 1개 이상 | 백엔드 mapper | 실제 제출되고 검증된 사용자 이미지 |
| `references` | `AIReferenceContext` | 필수 | 백엔드 권리 게이트·mapper | 허용된 공식 참조와 검수 사례 |
| `contractVersion` | `string` | 필수, non-null | 백엔드 | DTO 구조 버전. 현재 고정 상수는 미합의 |
| `policyVersion` | `string` | 필수, non-null | 백엔드 | 서버 판정 정책 버전. 현재 고정 상수는 미합의 |
| `requestedAt` | `string` | 필수, non-null | 백엔드 | 시간대가 포함된 유효한 ISO datetime |

`analysisId`, `contractVersion`, `policyVersion`, `requestedAt`은 프론트엔드가 신뢰 가능한 값으로 정하지 않는다. `specimenId`도 백엔드가 식별·연결하며 미확정이면 `null`로 둔다.

### 4.2 `AIProductContext`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `productId` | `string` | 필수 | 상품 데이터→mapper | 제품 ID. 공백 문자열 거부 |
| `nendoroidNumber` | `string` | 필수 | 상품 데이터 | 제품 번호. 숫자형으로 강제하지 않음 |
| `name` | `string` | 필수 | 상품 데이터 | 기준 제품명 |
| `localizedNames` | `LocalizedNames` | 필수 객체 | 상품 데이터 | 존재하는 언어만 포함 |
| `characterName` | `string` | 필수 | 상품 데이터 | 캐릭터명 |
| `seriesName` | `string \| null` | 필수, nullable | 상품 데이터 | 시리즈를 모르면 `null` |
| `manufacturer` | `string` | 필수 | 상품 데이터 | 제조사 |
| `edition` | `string \| null` | 필수, nullable | 상품 데이터 | 판본을 모르면 `null` |
| `release` | `ProductRelease \| null` | 필수, nullable | 상품 데이터 | 발매판 자체를 모르면 `null` |
| `janCode` | `string \| null` | 필수, nullable | 상품 데이터 | JAN 코드를 모르면 `null` |
| `expectedAccessories` | `ExpectedAccessory[]` | 필수, 빈 배열 허용 | 상품 데이터 | 예상 구성품. `accessoryId` 중복 금지 |

### 4.3 `LocalizedNames`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `ko` | `string` | 선택, non-null | 상품 데이터 | 한국어명이 있을 때만 포함; 빈 문자열 금지 |
| `en` | `string` | 선택, non-null | 상품 데이터 | 영어명이 있을 때만 포함; 빈 문자열 금지 |
| `ja` | `string` | 선택, non-null | 상품 데이터 | 일본어명이 있을 때만 포함; 빈 문자열 금지 |

### 4.4 `ProductRelease`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `type` | `"initial" \| "rerelease"` | 필수 | 상품 데이터 | 초판 또는 재판. 모르면 `release=null` |
| `releasedAt` | `string \| null` | 필수, nullable | 상품 데이터 | `YYYY-MM`, 정확한 `YYYY-MM-DD`, 또는 `null`; 실제 달력 날짜 검증 |

### 4.5 `ExpectedAccessory`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `accessoryId` | `string` | 필수 | 상품 데이터→mapper | 제품 안에서 고유, 정규화 후 중복 금지 |
| `name` | `string` | 필수 | 상품 데이터 | 구성품명 |
| `quantity` | `number \| null` | 필수, nullable | 상품 데이터 | 알면 1 이상의 정수, 모르면 `null` |
| `required` | `boolean \| null` | 필수, nullable | 상품 데이터 | 필수 구성품 여부를 모르면 `null` |

### 4.6 `AIImageInput`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `imageId` | `string` | 필수 | 백엔드 | 요청 안에서 고유 |
| `evidenceKey` | `EvidenceKey` | 필수 | 업로드 매핑→백엔드 검증 | 공통 8개 역할 중 하나; `parts` 금지 |
| `requirement` | `"required" \| "optional"` | 필수 | 백엔드 계산 | `getImageRequirement(evidenceKey)`와 반드시 일치 |
| `mimeType` | `SupportedImageMimeType` | 필수 | 파일 검사→mapper | `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif` |
| `asset` | `AssetReference` | 필수 | 백엔드 asset 계층 | 원본 바이트·URL 대신 불투명 참조 전달 |

사용자 이미지의 `imageId`와 `asset.referenceId`는 각각 요청 안에서 중복될 수 없다. `evidenceKey`도 중복될 수 없으며 두 번째 역할 중복은 `duplicate_evidence_key`로 거부한다. 전체 요청은 서로 다른 역할의 사진을 여러 장 가질 수 있지만 현재 계약은 역할별 최대 한 장이다.

### 4.7 `AssetReference`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `type` | `"internalReference"` | 필수 | 백엔드 asset 계층 | 현재 허용되는 유일한 asset 참조 종류 |
| `referenceId` | `string` | 필수 | 백엔드 asset 계층 | resolver가 바이트를 찾는 불투명 ID; 빈 문자열 금지 |

### 4.8 `AIReferenceContext`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `officialProductReferences` | `OfficialProductReference[]` | 필수, 빈 배열 허용 | 권리 게이트→mapper | 공식 제품 참조 목록 |
| `reviewedCases` | `ReviewedCase[]` | 필수, 빈 배열 허용 | 검수 사례 selector→mapper | 현재 분석 제품의 직접 비교 사례 |

### 4.9 `OfficialProductReference`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `referenceId` | `string` | 필수 | 백엔드 | 공식 참조 목록 안에서 고유 |
| `sourceType` | `"manufacturer" \| "licensor" \| "official_distributor"` | 필수 | 출처 데이터 | 허용된 공식 출처 분류 |
| `sourceUrl` | `string \| null` | 필수, nullable | 출처 데이터 | HTTP/HTTPS 출처 기록용. Provider 다운로드 주소가 아님 |
| `imageRole` | `ReferenceImageRole` | 필수 | 참조 mapper | 공통 참조 이미지 역할 |
| `edition` | `string \| null` | 필수, nullable | 출처 데이터 | 판본 불명은 `null` |
| `asset` | `AssetReference \| null` | 필수, nullable | 권리 게이트 | 텍스트 관찰만 있으면 `null`; URL로 자동 생성 금지 |
| `observations` | `ReferenceObservation[]` | 필수, 빈 배열 허용 | 검수 데이터 | 관찰 ID는 해당 참조 안에서 고유 |

### 4.10 `ReferenceObservation`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `referenceObservationId` | `string` | 필수 | 참조/사례 mapper | 부모 참조 또는 사례 안에서 고유 |
| `evidenceKey` | `EvidenceKey` | 필수 | 검수 데이터 | 관찰 대상 사진 역할 |
| `signalCode` | `string` | 필수 | 검수 데이터 | 비어 있지 않은 코드; registry는 아직 미구현 |
| `objectRole` | `ObjectRole` | 필수 | 검수 데이터 | `authentic`, `counterfeit`, `comparison`, `uncertain`, `mixed_parts` |
| `description` | `string` | 필수 | 검수 데이터 | 관찰 설명, 빈 문자열 금지 |

### 4.11 `ReviewedCase`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `caseId` | `string` | 필수 | 사례 selector | 사례 목록 안에서 고유 |
| `productId` | `string` | 필수 | 사례 데이터 | 반드시 요청의 `product.productId`와 같아야 함 |
| `edition` | `string \| null` | 필수, nullable | 사례 데이터 | 판본 불명은 `null` |
| `evidenceStrength` | `EvidenceStrength` | 필수 | 사례 데이터 | 공통 근거 강도 값. 허용 입력과 판정 사용 가능성은 별개 |
| `label` | `CaseLabel` | 필수 | 사례 데이터 | 사례 상태 라벨 |
| `observations` | `ReferenceObservation[]` | 필수, 빈 배열 허용 | 사례 데이터 | 관찰 ID는 사례 안에서 고유 |
| `assets` | `ReviewedCaseAsset[]` | 필수, 빈 배열 허용 | 권리 게이트→mapper | 권리 허용된 사례 이미지 |

다른 제품 사례는 현재 `reviewedCases`에 넣을 수 없다. 제품 공통 검사 지식이 필요하면 향후 별도 계약으로 분리해야 하며, 다른 제품의 부품·관절·포장 특징을 현재 제품의 직접 정답으로 적용해서는 안 된다. `unreviewed_community_question`은 계약 호환 입력이지만 최종 판정 근거로 사용할 수 있다는 뜻은 아니다.

### 4.12 `ReviewedCaseAsset`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `assetId` | `string` | 필수 | 사례 mapper | 사례 안에서 고유 |
| `imageRole` | `ReferenceImageRole` | 필수 | 사례 데이터 | 참조 이미지 역할 |
| `objectRole` | `ObjectRole` | 필수 | 사례 데이터 | 이미지 속 대상의 역할; 비교 이미지는 `comparison` 가능 |
| `asset` | `AssetReference` | 필수 | 권리 게이트 | 권리 검사를 통과한 내부 참조 |

### 4.13 요청 validator 공통 규칙

- `nullable`은 필드가 반드시 존재하되 값이 없음을 `null`로 표현한다. `optional`은 필드 자체를 생략할 수 있다는 뜻이며 현재 요청 계약에서는 `LocalizedNames.ko/en/ja`만 선택 필드이다.
- 비어 있지 않은 문자열은 앞뒤 공백을 제거하고 내부 공백은 유지한다. 공백만 있는 값은 거부하며 성공 DTO에는 정규화된 값이 반환된다.
- 모든 계약 객체는 strict object로 검증하여 알 수 없는 필드를 거부한다.
- 중복은 정규화된 ID 기준으로 검사하고, 오류 `path`는 파싱 실패 항목이 앞에 있어도 원래 배열 인덱스를 보존한다.
- `requestedAt`은 시간대가 포함된 ISO datetime이어야 한다.
- runtime validator는 식별자가 UUID인지까지 강제하지 않는다.
- 실제 이미지 파일 크기, 총 이미지 수 상한, 이미지 디코딩 가능 여부는 DTO validator 범위가 아니며 백엔드 입력 계층에서 합의·구현해야 한다.

## 5. 이미지 asset 전달 방식

실제 계약은 URL이나 Base64가 아니라 다음 불투명 참조만 허용한다.

```ts
{
  type: "internalReference";
  referenceId: string;
}
```

`referenceId`는 향후 요청 단위 resolver가 실제 `File` 또는 byte 데이터를 찾기 위한 키이다. resolver 결과는 Gemini Adapter가 Base64 `inlineData` 같은 Provider 형식으로 변환할 수 있다. resolver와 Adapter는 아직 미구현이며 기존 route가 이미 resolver를 사용한다는 뜻이 아니다. 현재 route의 직접 Base64 변환은 legacy 흐름으로 그대로 유지한다. DTO에는 파일시스템 경로, R2/S3 내부 URL, 서명 URL, Base64, 원본 파일명, 세션·인증 토큰, 사용자 ID·연락처·판매자 정보를 넣지 않는다.

| 백엔드 책임 | 현재 상태 |
|---|---|
| 실제 파일/바이트를 찾는 resolver의 위치와 인터페이스 | **백엔드 협의 필요** |
| Provider 호출 시 바이트·스트림·제한된 URL 중 안전한 전달 방식 | **백엔드 협의 필요** |
| 내부 저장소 주소 은닉, 접근 권한, 참조 만료 처리 | 원칙만 확정, 구현은 **백엔드 협의 필요** |
| 파일 크기, 실제 MIME, 디코딩 가능 여부, 이미지 개수 검증 | **백엔드 협의 필요** |
| HEIC/HEIF의 Provider 지원 여부와 변환 위치 | **백엔드 협의 필요** |
| 개인정보와 구매내역 마스킹 | 원칙만 확정, 세부 정책은 **백엔드 협의 필요** |

권리 흐름은 `외부 출처 레코드 → 권리·AI 추론 허용 여부 검사 → 허용된 자료만 AssetReference 생성 → AIAnalysisRequestDto 포함`이다. `unknown_link_only` 또는 `allowAiInference=false` 자료는 다운로드·캐시·프록시·임베딩·학습하거나 `asset`으로 변환하면 안 된다. 요청 validator는 ID 형식만 검사하며 실제 권리 상태는 알 수 없으므로 권리 게이트는 DTO mapper보다 먼저 실행해야 한다.

## 6. `AIObservationResponseDto` 전체 계약

### 6.1 `AIObservationResponseDto`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `analysisId` | `string` | 필수 | Adapter/응답 조립 | 요청 `analysisId`와 일치 |
| `observations` | `AIImageObservation[]` | 필수 | 모델 관찰→Adapter | 요청 이미지마다 정확히 하나 |
| `referenceMatches` | `AIReferenceMatch[]` | 필수, 빈 배열 허용 | 모델 관찰→Adapter | 검수 사례와 현재 관찰의 구체적 연결 |
| `modelExecution` | `AIModelExecution` | 필수 | **Provider Adapter** | 실제 실행 메타데이터. LLM 출력으로 신뢰하지 않음 |
| `contractVersion` | `string` | 필수 | Adapter/응답 조립 | 요청 `contractVersion`과 일치 |

### 6.2 `AIImageObservation`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `imageId` | `string` | 필수 | 모델 관찰 | 요청 이미지 ID와 1:1 연결 |
| `evidenceKey` | `EvidenceKey` | 필수 | 모델 관찰 | 해당 요청 이미지 역할과 일치 |
| `status` | `"match" \| "concern" \| "unclear"` | 필수 | 모델 관찰 | `match`는 위험 신호 미확인이지 정품 인증이 아님 |
| `quality` | `AIImageQuality` | 필수 | 모델 관찰 | 판독 가능성과 재촬영 필요성 |
| `identityCheck` | `AIIdentityCheck` | 필수 | 모델 관찰 | 선택 상품과 사진의 정체성 일치 여부 |
| `textIntegrity` | `TextIntegrity` | 필수 | 모델 관찰 | 역할별 문자 무결성 상태 |
| `signals` | `AIObservationSignal[]` | 필수, 빈 배열 허용 | 모델 관찰 | 구조화된 원시 신호 |
| `narrative` | `AIObservationNarrative` | 필수 | 모델 관찰 | 사용자 설명 후보. 최종 보고서 문구가 아님 |

### 6.3 `AIImageQuality`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `readable` | `boolean` | 필수 | 모델 관찰 | `status=match`이면 반드시 `true` |
| `issues` | `ImageQualityIssue[]` | 필수, 1개 이상 | 모델 관찰 | 중복 금지. 문제 없으면 정확히 `["none"]`; `none`과 다른 값 병용 금지 |
| `recaptureNeeded` | `boolean` | 필수 | 모델 관찰 | `true`이면 `narrative.userAction` 필수 |

### 6.4 `AIIdentityCheck`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `status` | `"match" \| "mismatch" \| "unclear"` | 필수 | 모델 관찰 | `mismatch`이면 observation `status=concern` |
| `observedProductNumber` | `string \| null` | 필수, nullable | 모델 관찰 | 관찰할 수 없으면 `null`, 빈 문자열 금지 |
| `observedProductName` | `string \| null` | 필수, nullable | 모델 관찰 | 관찰할 수 없으면 `null`, 빈 문자열 금지 |
| `reason` | `string` | 필수 | 모델 관찰 | 상태 근거, 빈 문자열 금지 |

`unclear`만으로 가품 concern을 만들지 않는다. `mismatch`는 선택 제품과 사진의 충돌이지 사진 속 다른 제품 자체가 가품이라는 확정이 아니다.

### 6.5 `AIObservationSignal`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `signalCode` | `string` | 필수 | 모델 관찰 | observation 안에서 고유; registry는 아직 미구현 |
| `severity` | `"info" \| "weak" \| "clear"` | 필수 | 모델 관찰 | `concern`과 `clear`는 상호 필수 |
| `region` | `NormalizedImageRegion \| null` | 필수, nullable | 모델 관찰 | 위치를 특정하지 못하면 `null` |
| `observedValue` | `string \| null` | 필수, nullable | 모델 관찰 | 실제 보이는 값 |
| `expectedValue` | `string \| null` | 필수, nullable | 모델 관찰 | 참조상 기대값 |
| `referenceIds` | `string[]` | 필수, 빈 배열 허용 | 모델 관찰 | 요청의 공식 `referenceId` 또는 reviewed `caseId`만 허용, 중복 금지 |
| `modelScore` | `number \| null` | 필수, nullable | 모델 관찰 | 유한한 0~1 내부 후보 점수. 사용자 확률·confidence가 아님 |

`status=concern`에는 `severity=clear` 신호가 최소 하나 필요하고, clear 신호가 있으면 status는 concern이어야 한다. `match`와 `unclear`에는 clear 신호를 둘 수 없다. weak 신호나 `modelScore`만으로 concern을 만들 수 없다.

### 6.6 `NormalizedImageRegion`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `x` | `number` | 필수 | 모델 관찰 | 유한한 0~1, `x + width <= 1` |
| `y` | `number` | 필수 | 모델 관찰 | 유한한 0~1, `y + height <= 1` |
| `width` | `number` | 필수 | 모델 관찰 | 유한한 0 초과~1 |
| `height` | `number` | 필수 | 모델 관찰 | 유한한 0 초과~1 |

### 6.7 `AIObservationNarrative`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `title` | `string` | 필수 | 모델 관찰 | 짧은 설명 후보, 빈 문자열 금지 |
| `visibleEvidence` | `string` | 필수 | 모델 관찰 | 사진에서 직접 보이는 근거 |
| `reason` | `string` | 필수 | 모델 관찰 | 관찰 해석 이유 |
| `userAction` | `string \| null` | 필수, nullable | 모델 관찰 | 재촬영 필요 시 반드시 non-null |

문자열은 앞뒤 공백을 제거한다. 명시적 패턴으로 정품 인증·정품 보증·`100% 정품`·가품 확정 표현을 금지한다. “정품을 인증하지 않습니다”, “가품으로 확정할 수 없습니다”와 같은 안전한 부정형·면책 문장은 허용한다. narrative는 사용자 표시 후보이며 최종 summary는 보고서 계층이 만든다.

### 6.8 `AIReferenceMatch`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `caseId` | `string` | 필수 | 모델 관찰 | 요청 `reviewedCases`에 있는 ID만 허용, match 목록에서 고유 |
| `similarity` | `"high" \| "medium" \| "low"` | 필수 | 모델 관찰 | 구체적 관찰의 유사도 분류 |
| `imageIds` | `string[]` | 필수, 1개 이상 | 모델 관찰 | 요청 이미지 ID만 허용, 중복 금지 |
| `signalCodes` | `string[]` | 필수, 1개 이상 | 모델 관찰 | 지정 이미지의 실제 signal만 허용, 중복 금지 |
| `reason` | `string` | 필수 | 모델 관찰 | 구체적 특징이 겹치는 이유 |

검증은 `caseId ↔ imageId ↔ signalCode` 연결을 확인한다. 지정 이미지 중 해당 `signalCode`를 가진 signal의 `referenceIds`에 match의 `caseId`가 실제로 포함되어야 한다. 공식 `referenceId`는 `caseId` 대신 사용할 수 없다.

### 6.9 `AIModelExecution`

| 필드 | 타입 | 필수/nullable | 생성 또는 제공 주체 | 의미 및 검증 규칙 |
|---|---|---|---|---|
| `provider` | `string` | 필수 | Provider Adapter | 실제 Provider, 빈 문자열 금지 |
| `modelName` | `string` | 필수 | Provider Adapter | 실제 모델명, 빈 문자열 금지 |
| `modelVersion` | `string \| null` | 필수, nullable | Provider Adapter | 확인 가능한 모델 버전 |
| `promptVersion` | `string \| null` | 필수, nullable | Provider Adapter | 적용한 프롬프트 버전 |
| `knowledgeVersion` | `string \| null` | 필수, nullable | Provider Adapter | 적용한 지식 버전 |
| `completedAt` | `string` | 필수 | Provider Adapter | 시간대가 포함된 유효한 ISO datetime |

의도한 흐름은 `모델 원시 JSON → 원시 payload 검증(미구현) → Adapter가 modelExecution 부착 → AIObservationResponseDto 검증·완성`이다. `modelExecution`은 LLM이 주장한 값을 신뢰하지 않고 Adapter가 실제 실행 정보로 작성한다. API 키, 비용, 토큰, 내부 오류 스택은 포함하지 않는다.

### 6.10 요청과 응답의 연결 및 제외 필드

- 요청 이미지마다 observation이 정확히 하나 있어야 한다. 순서는 달라도 되며 `imageId`로 연결한다.
- 응답의 `imageId`와 `evidenceKey`는 요청과 일치해야 하고 업로드하지 않은 사진을 언급할 수 없다.
- 응답 신호의 `referenceIds`는 요청에 포함된 공식 reference ID 또는 reviewed case ID만 사용할 수 있다.
- 문자 적용 역할(`boxFront`, `boxBack`, `barcode`, `baseMark`, `purchaseProof`)은 `not_applicable`을 쓸 수 없다. 비적용 역할(`facePaint`, `figureFull`, `accessories`)은 `not_applicable`이어야 한다.
- `textIntegrity=garbled`이면 status는 concern이어야 한다. `unclear`나 `limited_anomaly`만으로 clear concern을 강제하지 않는다.
- 최종 verdict, 정품·가품 확률, confidence, 최종 summary, 최종 disclaimer, evidence completeness는 의도적으로 응답 DTO에서 제외한다. 서버 정책과 `AnalysisReportDto`가 담당할 영역이다.

## 7. 요청·응답 예시

### 7.1 validator를 통과하는 최소 요청

```json
{
  "analysisId": "analysis-2026-001",
  "specimenId": null,
  "product": {
    "productId": "nendoroid-803",
    "nendoroidNumber": "803",
    "name": "Nendoroid Conan Edogawa",
    "localizedNames": { "ko": "넨도로이드 에도가와 코난" },
    "characterName": "Conan Edogawa",
    "seriesName": "Detective Conan",
    "manufacturer": "Good Smile Company",
    "edition": null,
    "release": null,
    "janCode": null,
    "expectedAccessories": []
  },
  "images": [
    {
      "imageId": "image-box-front-1",
      "evidenceKey": "boxFront",
      "requirement": "required",
      "mimeType": "image/jpeg",
      "asset": { "type": "internalReference", "referenceId": "asset-upload-1" }
    }
  ],
  "references": {
    "officialProductReferences": [],
    "reviewedCases": []
  },
  "contractVersion": "3.0-draft",
  "policyVersion": "policy-draft-1",
  "requestedAt": "2026-07-22T15:00:00+09:00"
}
```

필수 역할 네 개가 빠져 있지만 요청 validator는 통과하고, 누락 목록은 `boxBack`, `barcode`, `baseMark`, `facePaint`로 별도 계산된다.

### 7.2 위 요청과 일치하며 validator를 통과하는 최소 응답

```json
{
  "analysisId": "analysis-2026-001",
  "observations": [
    {
      "imageId": "image-box-front-1",
      "evidenceKey": "boxFront",
      "status": "match",
      "quality": {
        "readable": true,
        "issues": ["none"],
        "recaptureNeeded": false
      },
      "identityCheck": {
        "status": "match",
        "observedProductNumber": "803",
        "observedProductName": "Nendoroid Conan Edogawa",
        "reason": "선택한 제품 번호와 이름이 전면 표기와 일치합니다."
      },
      "textIntegrity": "coherent",
      "signals": [],
      "narrative": {
        "title": "박스 정면 관찰",
        "visibleEvidence": "제품 번호와 이름이 선명하게 보입니다.",
        "reason": "사진에서 직접 확인되는 범위에 명확한 위험 신호가 없습니다.",
        "userAction": null
      }
    }
  ],
  "referenceMatches": [],
  "modelExecution": {
    "provider": "google",
    "modelName": "gemini-placeholder",
    "modelVersion": null,
    "promptVersion": null,
    "knowledgeVersion": null,
    "completedAt": "2026-07-22T15:00:03+09:00"
  },
  "contractVersion": "3.0-draft"
}
```

두 JSON은 현재 validator로 검증했으며 요청과 응답 모두 성공한다. 버전 문자열은 validator가 요구하는 형식을 보여주는 예시일 뿐 승인된 버전이 아니다.

### 7.3 같은 `accessories` 역할 사진 두 장은 거부

아래 두 항목은 `imageId`와 `asset.referenceId`가 각각 달라도 `evidenceKey=accessories`가 중복되므로 잘못된 요청이다.

```json
[
  {
    "imageId": "image-accessories-1",
    "evidenceKey": "accessories",
    "requirement": "optional",
    "mimeType": "image/jpeg",
    "asset": { "type": "internalReference", "referenceId": "asset-accessories-1" }
  },
  {
    "imageId": "image-accessories-2",
    "evidenceKey": "accessories",
    "requirement": "optional",
    "mimeType": "image/png",
    "asset": { "type": "internalReference", "referenceId": "asset-accessories-2" }
  }
]
```

두 번째 항목의 실제 배열 위치를 가리키는 issue가 생성된다.

```json
{
  "path": "$.images[1].evidenceKey",
  "code": "duplicate_evidence_key",
  "message": "Only one image is allowed per evidence role."
}
```

## 8. validator 오류 형식

```ts
type ValidationResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      issues: Array<{
        path: string;
        code: string;
        message: string;
      }>;
    };
```

validator는 가능한 문제를 `issues`에 구조화하며 성공 시 정규화된 DTO를 반환한다. 배열 일부가 파싱에 실패하더라도 중복 오류 `path`는 필터링 후 위치가 아니라 실제 입력 인덱스를 가리킨다.

백엔드 합의가 필요한 경계는 다음과 같다.

- 내부 validator issue를 외부 HTTP 오류 응답과 동일시하지 않는다.
- 어떤 `code`와 `path`를 클라이언트에 노출할지 별도 결정해야 한다.
- 사용자 입력 실패, AI 응답 검증 실패, Provider 타임아웃·장애를 어떤 HTTP status와 서비스 오류 코드로 변환할지 합의해야 한다.
- 원본 모델 응답, 내부 storage 식별 정보, 오류 stack을 사용자에게 노출하지 않는다.

## 9. 현재 테스트 및 검증 상태

2026-07-22에 다음 명령을 직접 실행했다.

```bash
node --test scripts/ai-contract-common.test.mjs scripts/ai-analysis-request.test.mjs scripts/ai-observation-response.test.mjs
```

| 테스트 영역 | 수 | 결과 |
|---|---:|---|
| 공통 계약 | 6 | 통과 |
| 요청 DTO | 27 | 통과 |
| 응답 DTO | 25 | 통과 |
| 합계 | 58 | **58 통과, 0 실패, 0 skipped** |

실행 시점에 `node_modules` 디렉터리가 없어 새 의존성을 설치하지 않는 조건에 따라 `npm run typecheck`와 `npm run lint`는 실행하지 않았다. 이 저장소의 `.mjs` 테스트는 TypeScript 소스를 임시 변환해 runtime 동작을 확인하지만, Node 테스트 통과가 완전한 TypeScript typecheck를 대신하지 않는다. 의존성이 준비된 통합 저장소에서 typecheck와 lint를 다시 실행해야 한다.

## 10. 기존 코드와의 충돌 및 마이그레이션 주의사항

| 영역 | 현재 legacy 구현 | 새 계약과의 차이·주의사항 |
|---|---|---|
| 기존 계약 | `app/api/analyze/analysis-contract.ts`가 별도 `EvidenceKey`, finding, case match, verdict를 정의 | 공통 타입과 중복된다. legacy에는 `parts`와 최종 verdict가 있고 새 응답에는 verdict가 없다 |
| 사례 타입 | `app/counterfeit-cases.ts`의 `CounterfeitEvidenceKey`가 별도로 존재 | `parts`를 포함하며 새 `EvidenceKey`와 중복·충돌한다 |
| route 업로드 | `app/api/analyze/route.ts`가 `formData.get("evidence:<key>")`를 역할마다 한 번 호출 | 기존 route와 새 DTO 모두 역할별 최대 한 장이라는 점에서 일치한다 |
| 사진 누락 | legacy route는 핵심 사진 4장 미만이면 요청을 거부 | 새 요청 validator는 이미지가 1장 이상이면 필수 역할 누락 자체로 거부하지 않는다 |
| asset 전달 | legacy route가 업로드를 Base64 `inlineData`로 변환하고 공식 URL을 다운로드 | 새 DTO는 `AssetReference`만 전달한다. 향후 resolver·Adapter가 필요하지만 아직 미구현이다 |
| MIME | legacy route와 새 DTO 모두 JPEG/PNG/WebP/HEIC/HEIF 문자열을 수용 | 실제 Provider의 HEIC/HEIF 처리·변환 정책은 미합의 |
| 프롬프트 | `app/api/analyze/analysis-prompt.ts`가 `parts`, model verdict, legacy finding/caseMatches를 지시 | 새 DTO의 `accessories`, observation signal, 서버 verdict 책임과 충돌한다 |
| Gemini schema | `app/api/analyze/analysis-response-schema.ts`가 legacy verdict/findings/caseMatches union을 별도 정의 | 새 공통 union 및 새 응답 구조와 중복된다. 새 quality/identity/signals/modelExecution 구조가 없다 |
| 기존 응답 | route가 legacy analysis와 verification, publish token, meta를 반환 | `AIObservationResponseDto`는 AI 내부 관찰 계약이며 외부 보고서 응답이 아니다 |
| 연결 상태 | route는 새 contracts를 import하지 않음 | 마이그레이션 전까지 두 체계가 병존하며 서비스 동작은 legacy 기준이다 |

### DTO validator와 사진 호출 정책

```text
DTO validator: 데이터 구조와 객체 관계를 검사
기존 route: 현재 서비스의 AI 호출 최소 사진 정책을 적용
향후 서버 정책: 필수 사진 조합, 비용, UX를 고려해 호출 여부를 결정
```

새 요청 validator는 이미지 최소 한 장을 요구하지만 필수 사진 누락 자체는 실패로 만들지 않는다. 기존 route의 필수 사진 4장 이상 규칙은 현재 서비스 동작으로 유지하며 DTO validator에 복제하지 않는다. 향후 호출 정책의 최종 조건은 별도 서버 정책 합의 대상이다.

### legacy verdict와 observation-only 계약의 병존

| 구분 | 현재 상태 |
|---|---|
| 현재 서비스 | 모델이 verdict를 출력하는 legacy Gemini 흐름 사용 |
| 새 AI 계약 | verdict·정가품 확률·confidence·최종 summary가 없는 observation-only 구조 구현됨 |
| 현재 연결 상태 | 서로 연결되지 않고 병존 |
| 향후 전환 | Provider, Adapter, 서버 판정 정책 완성 후 별도 통합 단계에서 수행 |

### DB·R2 영향

역할별 최대 한 장 결정은 현재 저장 식별 방향인 `verificationId + evidenceKey`와 `verification-reports/{verificationId}/{evidenceKey}.{extension}`에 맞는다. 따라서 다중 이미지 지원을 위한 DB migration은 필요하지 않다. 다만 향후 `parts → accessories` 전환에서는 기존 DB row와 R2 object key 호환 문제를 별도로 처리해야 한다. 이번 단계에서는 DB schema, 기존 row, R2 object key를 변경하거나 마이그레이션하지 않는다.

### 코드와 문서 사이 주의사항

- `app/api/analyze/contracts/README.md`가 설명하는 “모델 원시 JSON → 응답 payload validator → Adapter가 `modelExecution` 부착” 흐름은 목표 책임 경계이다. 현재는 Adapter와 모델 원시 payload 전용 계약·validator가 없고, 구현된 함수는 완성된 `AIObservationResponseDto`를 요청과 대조하는 validator이다.
- 계약 README의 권리 게이트·resolver 설명도 원칙과 향후 경계이며 현재 route 구현은 공식 URL 다운로드와 Base64 inline 전달을 사용한다.
- 따라서 README의 향후 흐름을 현재 서비스가 이미 채택한 것으로 해석하면 안 된다.

이번 문서 작업에서는 위 충돌을 마이그레이션하거나 기존 파일을 수정하지 않는다.

## 부록 A. 계약 값 Registry

이 부록의 값 목록은 `app/api/analyze/contracts/common.ts`, `app/api/analyze/contracts/ai-analysis-request.ts`, `app/api/analyze/contracts/ai-observation-response.ts`의 `*_VALUES` 배열을 기준으로 한다. 아래 목록은 **구현된 타입·validator 계약**이며, 각 값을 운영상 허용하거나 최종 판정에 사용할지는 별도 서버 정책의 **미합의** 사항일 수 있다.

### A.1 사진과 관찰 공통 값

#### `EvidenceKey`

| 값 | requirement | 의미 |
|---|---|---|
| `boxFront` | `required` | 박스 정면 |
| `boxBack` | `required` | 박스 뒷면 |
| `barcode` | `required` | 바코드 |
| `baseMark` | `required` | 받침대 각인 |
| `facePaint` | `required` | 얼굴 근접 |
| `figureFull` | `optional` | 본체 전체 |
| `accessories` | `optional` | 구성품 |
| `purchaseProof` | `optional` | 구매내역 |

#### `ImageRequirement`

| 값 | 의미 |
|---|---|
| `required` | 기본 촬영 안내상 필수 역할. 누락 자체가 요청 validator 실패라는 뜻은 아님 |
| `optional` | 사용자가 선택적으로 추가하는 역할. 제출되면 분석 대상 |

#### `ObservationStatus`

| 값 | 의미 |
|---|---|
| `match` | 사진에서 명확한 위험 신호가 확인되지 않음. **정품 인증이나 보증을 뜻하지 않음** |
| `concern` | 사진에서 직접 지목할 수 있는 명확한 비정상 신호가 있음. `clear` signal이 최소 하나 필요 |
| `unclear` | 화질이나 정보 부족으로 판단할 수 없음 |

#### `TextIntegrity`

| 값 | 의미 |
|---|---|
| `coherent` | 관찰 가능한 문자가 문맥상 일관됨 |
| `limited_anomaly` | 제한된 문자 이상이 있으나 단독으로 명확한 concern을 강제하지 않음 |
| `garbled` | 실제 인쇄 문자열이 깨진 명확한 이상. observation은 `concern`이어야 함 |
| `unclear` | 반사·흐림·OCR 한계 등으로 실제 문자열 상태를 판단할 수 없음 |
| `not_applicable` | 해당 사진 역할에 문자 검사를 기본 적용하지 않음 |

문자 검사 적용 역할은 `boxFront`, `boxBack`, `barcode`, `baseMark`, `purchaseProof`이며 이 역할들은 `not_applicable`을 사용할 수 없다. 비적용 역할은 `facePaint`, `figureFull`, `accessories`이며 이 역할들은 `not_applicable`이어야 한다. `purchaseProof` 문자 이상은 거래 보조 관찰이며 피규어 가품을 직접 확정하는 규칙이 아니다.

#### `ImageQualityIssue`

| 값 | 의미 |
|---|---|
| `blur` | 초점 흐림 또는 흔들림 |
| `glare` | 반사광으로 주요 영역이 가려짐 |
| `too_dark` | 지나치게 어두움 |
| `overexposed` | 과노출로 세부가 소실됨 |
| `cropped` | 필요한 영역이 프레임 밖으로 잘림 |
| `low_resolution` | 해상도가 낮아 세부 판독이 어려움 |
| `obstructed` | 손·물체 등으로 관찰 영역이 가려짐 |
| `wrong_view` | 요청 역할과 맞지 않는 촬영 방향·대상 |
| `none` | 확인된 품질 문제가 없음 |

`issues`는 최소 한 값이 필요하다. `none`은 정확히 단독으로만 사용할 수 있으며 다른 issue와 함께 사용할 수 없다. 같은 issue의 중복도 허용하지 않는다.

#### `IdentityCheckStatus`

| 값 | 의미 |
|---|---|
| `match` | 관찰된 제품 정체성이 선택 제품과 일치 |
| `mismatch` | 관찰된 번호·이름 등이 선택 제품과 충돌; observation은 `concern`이어야 함 |
| `unclear` | 정체성을 판독할 수 없음; 이것만으로 concern을 만들 수 없음 |

#### `SignalSeverity`

| 값 | 의미 |
|---|---|
| `info` | 설명 또는 문맥 제공용 정보 신호 |
| `weak` | 제한적이거나 단독으로 확정하기 어려운 약한 신호 |
| `clear` | 사진에서 직접 지목할 수 있는 명확한 신호. 존재하면 status는 `concern`이어야 함 |

#### `ObjectRole`

| 값 | 의미 |
|---|---|
| `authentic` | 정품으로 분류된 참조 객체 |
| `counterfeit` | 가품으로 분류된 참조 객체 |
| `comparison` | 양측 또는 특징 비교를 위한 객체 |
| `uncertain` | 객체 상태가 불확실함 |
| `mixed_parts` | 정품·가품 또는 출처가 다른 부품이 혼합된 객체 상태 |

`mixed_parts`는 객체의 정가품 상태이다. legacy 사용자 사진 역할인 `parts`와는 다른 개념이며 새 `EvidenceKey`에는 `parts`가 없다.

### A.2 사례 근거와 라벨 값

#### `EvidenceStrength`

| 값 | 짧은 의미 |
|---|---|
| `official_confirmed` | 제조사·권리자 등 공식 근거로 확인된 판단 |
| `expert_reviewed` | 새 계약에서 향후 전문가 검수 완료 결과를 표현하기 위한 값 |
| `side_by_side_author_asserted` | 작성자가 나란히 비교한 자료를 근거로 주장한 판단 |
| `author_asserted` | 작성자 본인의 주장으로 부여된 판단 |
| `community_catalog_asserted` | 커뮤니티 카탈로그가 주장한 분류 |
| `community_reference` | 커뮤니티 참조 자료 수준의 근거 |
| `unreviewed_community_question` | 검수되지 않은 커뮤니티 질문·문의 자료 |

`author_asserted`, `community_catalog_asserted`, `community_reference`, `unreviewed_community_question`은 기존 연구 데이터 호환값이다. 계약에서 읽을 수 있는 값과 서버 최종 판정에 사용할 수 있는 근거는 별개이다. 특히 `unreviewed_community_question`은 확정 라벨이나 최종 판정 근거로 사용할 수 없다. 최종 판정에서 어떤 strength를 허용할지는 서버 판정 정책에서 아직 **미합의**이다.

#### `CaseLabel`

| 값 | 의미 |
|---|---|
| `authentic` | 정품 사례 |
| `counterfeit` | 가품 사례 |
| `comparison` | 비교 사례 |
| `uncertain` | 정가품 상태가 불확실한 사례 |
| `mixed_parts` | 혼합 부품 사례 |

`uncertain`은 사례의 상태를 나타내는 `CaseLabel` 값이며 `EvidenceStrength` 값이 아니다. 사례 라벨과 그 라벨을 뒷받침하는 근거 강도를 분리해 해석해야 한다.

### A.3 참조 이미지와 매칭 값

#### `ReferenceImageRole`

| 값 | 의미 |
|---|---|
| `productOverview` | 공식 제품 전체 개요 이미지 |
| `boxFront` | 박스 정면 참조 |
| `boxBack` | 박스 뒷면 참조 |
| `barcode` | 바코드 참조 |
| `baseMark` | 받침대 각인 참조 |
| `facePaint` | 얼굴 도색 참조 |
| `figureFull` | 본체 전체 참조 |
| `accessoriesOverview` | 구성품 전체 개요 참조 |

`ReferenceImageRole`은 공식 참조·검수 사례 asset을 분류하는 타입이고, `EvidenceKey`는 사용자 업로드를 분류하는 타입이다. 서로 동일한 union이 아니며 참조 측에는 `productOverview`, `accessoriesOverview`가 있고 사용자 업로드 측에는 `purchaseProof`, `accessories`가 있다.

#### `ReferenceSimilarity`

| 값 | 의미 |
|---|---|
| `high` | 지정 이미지의 실제 신호가 reviewed case 특징과 높게 유사 |
| `medium` | 중간 수준으로 유사 |
| `low` | 낮은 수준으로 유사하나 구체적 연결은 존재 |

유사도 값만으로 reference match가 성립하지 않는다. 요청에 존재하는 `caseId`, `imageId`와 해당 observation의 실제 `signalCode`·`referenceIds` 연결이 함께 검증되어야 한다.

### A.4 요청 DTO 전용 값

#### `ProductReleaseType`

| 값 | 의미 |
|---|---|
| `initial` | 초판 |
| `rerelease` | 재판 |

발매판을 모르면 임의로 `initial`을 선택하지 않고 `release` 전체를 `null`로 둔다.

#### `SupportedImageMimeType`

| 값 | 의미 |
|---|---|
| `image/jpeg` | JPEG 이미지 |
| `image/png` | PNG 이미지 |
| `image/webp` | WebP 이미지 |
| `image/heic` | HEIC 이미지 |
| `image/heif` | HEIF 이미지 |

이는 DTO validator가 허용하는 MIME 문자열 목록이다. Provider가 모든 형식을 직접 처리한다는 보장은 아니며 HEIC/HEIF 변환 위치와 실제 파일 검증 정책은 **미합의**이다.

#### `OfficialReferenceSourceType`

| 값 | 의미 |
|---|---|
| `manufacturer` | 제조사 공식 출처 |
| `licensor` | 라이선스 권리자 공식 출처 |
| `official_distributor` | 공식 유통사 출처 |

이 source type은 출처 분류일 뿐 asset 사용 권리를 자동으로 보장하지 않는다. 실제 권리 게이트 연결은 **미구현**이며 허용 판단 방식은 **미합의**이다.

## 11. 백엔드와 합의가 필요한 결정 사항

`결정`이 `미합의`인 항목은 현재 코드가 값을 허용하거나 방향을 제시하더라도 운영 정책으로 승인됐다는 뜻이 아니다.

| 번호 | 합의 주제 | 현재 제안 | 백엔드 확인 사항 | 결정 | 담당자 |
|---:|---|---|---|---|---|
| 1 | DTO 호출 경계와 내부 전용 여부 | 외부 API와 분리된 백엔드↔Provider 내부 계약 | 외부 노출·직렬화 경계, 모듈 위치 | 미합의 | 미지정 |
| 2 | `analysisId`·`specimenId` 생성 시점과 형식 | 백엔드 생성, specimen 미확정은 `null` | 생성 서비스, 재시도 시 ID 유지 여부 | 미합의 | 미지정 |
| 3 | 각 식별자 형식 | 현재 non-empty string만 강제 | `productId`, `imageId`, `referenceId`, `caseId`의 UUID/ULID/도메인 ID 규칙 | 미합의 | 미지정 |
| 4 | 계약·정책 버전 관리 | `contractVersion`과 `policyVersion` 분리 | 상수 소유 모듈, 배포·롤백·상승 규칙 | 미합의 | 미지정 |
| 5 | image asset resolver 위치·생명주기 | mapper 이후 Provider 직전에 resolve | 인터페이스, 캐시, 만료, 정리 책임 | 미합의 | 미지정 |
| 6 | 서명 URL과 Provider 노출 | DTO에는 URL 미포함 | Provider별 직접 URL 필요 여부, TTL·scope | 미합의 | 미지정 |
| 7 | MIME 변환과 크기 제한 | 입력 계층에서 검증·필요 시 변환 | HEIC/HEIF 변환 위치, 픽셀·byte 상한 | 미합의 | 미지정 |
| 8 | 역할별·전체 이미지 최대 수 | 역할별 최대 1장 | 전체 최대 개수와 파일 용량은 기존 서비스 유지; 향후 변경 시 재합의 | 역할별 1장 확정 | 미지정 |
| 9 | 필수 사진 누락 시 호출 여부 | validator는 허용, 누락 목록을 정책에 전달 | 최소 호출 조건과 비용·UX 정책 | 미합의 | 미지정 |
| 10 | 권리 게이트 위치·책임 | DTO mapper 이전 백엔드 계층 | 권리 데이터 소유자, 실패·감사 로그 | 미합의 | 미지정 |
| 11 | reviewed case 제품·근거 정책 | 동일 `productId` 강제; strength 입력과 판정 사용을 분리 | 허용 strength, 판본 일치, 최소 검수 수준 | 미합의 | 미지정 |
| 12 | `purchaseProof` 개인정보·판정 영향 | 사전 마스킹, 거래 보조 근거로만 사용 | 마스킹 항목, 저장 여부, 판정 weight 상한 | 미합의 | 미지정 |
| 13 | Provider timeout·retry·부분 실패 | Adapter 계층에서 표준화 | timeout, 재시도 횟수, idempotency, fallback | 미합의 | 미지정 |
| 14 | validator→HTTP 오류 변환 | 내부 issue와 외부 오류 분리 | status code, 공개 code/path/message | 미합의 | 미지정 |
| 15 | `modelExecution` 저장 범위 | 재현 가능한 버전 정보 저장 | model/prompt/knowledge version 보존과 조회 권한 | 미합의 | 미지정 |
| 16 | 로그 필드와 민감 정보 | ID·버전·issue code 위주, 원본/토큰/URL 금지 | 마스킹, sampling, 접근 통제 | 미합의 | 미지정 |
| 17 | DTO·관찰 DB 저장과 보존 | 필요 최소 범위만 저장 | 원본 DTO 여부, 암호화, 보존·삭제 기간 | 미합의 | 미지정 |
| 18 | legacy `parts` 마이그레이션 | 향후 DTO mapper에서 `parts → accessories`; 기존 서비스는 현재 유지 | DB·R2 키 호환, 백필 필요 여부와 전환 시점 | 미합의 | 미지정 |
| 19 | 기존 API와 새 DTO 병행 운영 | Adapter 준비 후 단계적 전환 고려 | feature flag, shadow 검증, rollback | 미합의 | 미지정 |
| 20 | DTO 하위 호환과 버전 상승 | 구조·의미 변경 시 명시적 버전 상승 | additive 변경 허용 범위, 지원 기간 | 미합의 | 미지정 |
| 21 | 최종 verdict 책임 경계 | 서버 정책만 verdict 생성, AI는 observation만 반환 | 정책 모듈 소유팀, 감사·override 규칙 | 미합의 | 미지정 |
| 22 | Provider 추상화 착수 승인 조건 | 본 표 핵심 경계와 DTO 기준선 승인 후 착수 | 필수 승인자, 미합의 중 blocking 항목 | 미합의 | 미지정 |

## 12. 합의 결과 기록란

| 항목 | 회의 후 기록 |
|---|---|
| 합의 일시 |  |
| 참석자 |  |
| 승인된 contract version |  |
| 승인된 policy version 또는 임시값 |  |
| 승인 항목 |  |
| 보류 항목 |  |
| 변경 요청 |  |
| 변경 담당자 |  |
| Provider 단계 착수 가능 여부 |  |
| 다음 검토 일시 |  |

# 진품·가품 판정 연구 자료

수집 시각: 2026-07-14T14:24:45+00:00

## 이 폴더의 역할

넨도로이드 진품·가품 위험을 연구하기 위한 출처 사례, 이미지 URL, 라벨, 검토 상태를 보관한다. 사람이 근거를 검토하고 AI 학습·평가 후보를 선별하는 작업 공간이며, 폴더 전체를 하나의 정답 데이터셋으로 취급하면 안 된다.

기본 제품 구조와 용어는 [`../domain/README.md`](../domain/README.md), 사용자 흐름과 분쟁 대응은 [`../service/README.md`](../service/README.md)에서 관리한다.
모델 성능을 재는 고정 시험 자료는 학습 후보와 섞지 않고 [`../evaluation/README.md`](../evaluation/README.md)에서 별도로 관리한다.

## 사람이 먼저 읽을 판별 교재

- [`visual_inspection_guide.md`](visual_inspection_guide.md): 제품 식별부터 증거 위계와 결과 표현까지의 시각 판별 절차
- [`official_case_studies.md`](official_case_studies.md): Good Smile 제품별 가품 비교에서 추출한 구조·포장·도색 사례
- [`official_feature_observations.csv`](official_feature_observations.csv): 공식 사례의 제품별 참조와 가품 관찰을 구조화한 특징 사전
- [`photo_capture_protocol.md`](photo_capture_protocol.md): 판매자 요청, 제조사 문의, AI 분석에 필요한 사진 규격
- [`packaging_text_inspection.md`](packaging_text_inspection.md): 일본어를 읽지 못해도 공식 포장과 글자 단위로 대조하는 절차
- [`community_case_studies.md`](community_case_studies.md): MFC·DCInside 제품별 비교에서 추출한 관찰과 범용화 금지 반례
- [`source_rights_policy.md`](source_rights_policy.md): 외부 사례 이미지의 출처 표시, 원본 URL 열람, 복제·AI 학습 가능 범위를 나누는 권리 정책
- [`../domain/condition_and_maintenance.md`](../domain/condition_and_maintenance.md): 정품 공정 편차와 노화를 가품으로 오판하지 않기 위한 반례

## 포함 자료

- `cases.csv` / `cases.jsonl`: 전체 출처 레코드 1,008건
- `candidate_counterfeit_cases.csv`: 근거 강도와 무관하게 현재 `counterfeit` 후보로 분류된 109건
- `training_seed_cases.csv`: 제조사 공식 확인 또는 상세 비교 출처 중 초기 검수 후보 49건
- `image_manifest.csv` / `image_manifest.jsonl`: 사례와 외부 이미지 URL의 연결 1,100건
- `training_seed_images.csv`: 초기 검수 후보 사례에 연결된 이미지 참조 424건
- `unique_image_manifest.csv`: 중복과 데이터 누출을 관리하기 위한 고유 이미지 URL 1,072건
- `review_queue.csv`: 결론이 확인되지 않은 커뮤니티 질문 874건
- `labeling_guide.md`: 라벨 정책, 오탐 방지, 촬영 기준, 데이터 분할 규칙
- `visual_inspection_guide.md`: 사람이 적용하는 증거 위계와 판별 순서
- `official_case_studies.md`: 제조사 공식 비교 사례의 제품별 관찰 노트
- `official_feature_observations.csv`: 제품·판본 적용 범위를 명시한 공식 비교 특징 25건
- `photo_capture_protocol.md`: 동일 개체 연결과 고정보량 부위 중심의 촬영 규격
- `packaging_text_inspection.md`: 작은 가나·기호·한자 형태·OCR을 검토하는 포장 문자 교재
- `official_packaging_text_observations.csv`: Good Smile 한국어 안내의 공식 문자·저작권·로고 비교 관찰 5건
- `community_case_studies.md`: MFC 7개 글과 DCInside 가이드의 사람 검토 노트
- `community_source_review_index.csv`: 커뮤니티 출처 식별자·근거 수준·권리 상태를 보관하는 링크 전용 색인
- `source_rights_policy.md`: 외부 사진·본문·메타데이터의 허용 범위와 학습 권리 게이트
- `collection_summary.md`: 사람이 읽는 수집 통계와 출처 요약
- `summary.json`: 프로그램이 읽는 수집 통계

이 폴더는 실제 이미지 파일을 재배포하지 않는다. 외부 이미지에는 원본 URL과 `rights_status=unknown_link_only`만 기록되어 있다.

## 근거 수준

- `official_confirmed`: 제조사가 가품 경고 또는 비교 자료를 공개한 사례
- `side_by_side_author_asserted`: 작성자가 진품과 가품을 나란히 비교한 사례. 제조사 확정은 아님
- `community_catalog_asserted`: 커뮤니티 카탈로그가 가품으로 분류한 후보
- `author_asserted`: 작성자가 가품이라고 주장한 후보
- `unreviewed_community_question`: 진위 여부를 질문했을 뿐 결론이 확인되지 않은 사례
- `community_reference`: 일반 안내 또는 토론 자료

근거 수준은 라벨의 출처를 설명할 뿐, 개별 이미지가 바로 학습 가능한지를 보장하지 않는다.

## 학습 자료로 승격하기 위한 조건

다음 조건을 모두 검토한 뒤에만 이미지 학습·평가 자료로 사용할 수 있다.

1. 제품 번호와 정확한 에디션이 확인되어야 한다.
2. 동일한 물리적 개체를 묶는 `specimen` 또는 이에 준하는 식별 정보가 있어야 한다.
3. 이미지 안의 대상이 `authentic`, `counterfeit`, `comparison`, `uncertain`, `mixed_parts` 중 무엇인지 사람 검수가 끝나야 한다.
4. 진품과 가품이 함께 있는 비교 이미지는 영역 또는 크롭 단위의 `object_role`이 필요하다.
5. 이미지 사용 권리, 허용 목적, 출처, 확인일, 삭제 요청 절차가 기록되어야 한다.
6. 동일 제품·실물·근접 중복 이미지가 학습/검증/테스트 세트에 나뉘지 않아야 한다.
7. 같은 제품과 비슷한 각도의 진품 실물 사진이 함께 있어야 한다.

## 사용하면 안 되는 방식

- `candidate_counterfeit_cases.csv` 전체를 확정 가품 정답으로 학습하지 않는다.
- `review_queue.csv`를 진품 또는 가품 라벨로 사용하지 않는다.
- 비교 이미지 전체에 `counterfeit` 단일 라벨을 붙이지 않는다.
- 낮은 가격, 해외 판매, 중국 생산, OEM 문구, 스티커 부재를 단독 정답 신호로 만들지 않는다.
- 공식 렌더 이미지만 진품 음성 데이터로 사용하지 않는다.
- 판매자 이름, 사용자명, 주소, 영수증 개인정보를 모델 입력이나 학습 데이터에 포함하지 않는다.
- `unknown_link_only` 사진을 핫링크·프록시·캐시하거나 외부 AI에 전송하지 않는다.
- MFC의 `CC BY-NC-ND` 기본 표시만으로 크롭·주석·증강·상업 서비스·모델 학습 권리가 확보됐다고 가정하지 않는다.

## 권장 작업 흐름

1. `summary.json`과 `collection_summary.md`로 현재 범위를 확인한다.
2. `labeling_guide.md`의 기준으로 사례와 이미지 역할을 검수한다.
3. 공식 확인 자료와 커뮤니티 주장을 분리한다.
4. 제품 번호, 에디션, 실물 개체, 이미지 역할을 보완하고 `source_rights_policy.md`의 권리 게이트를 통과시킨다.
5. 검수 완료 결과만 가져오기 스크립트를 통해 `app/data/`로 생성한다.
6. 고정 평가 세트에서 오탐과 특히 가품을 낮은 위험으로 보는 거짓 음성을 확인한다.

## 주요 출처 계열

- [Good Smile 가품 안내 한국어판](https://support.goodsmile.com/hc/ko/articles/14951135720345)
- [Good Smile 과거 제품별 가품 목록](https://partner.goodsmile.info/support/eng/fake/listing/)
- [일본 넨도로이드 커뮤니티 가품 카탈로그](https://w.atwiki.jp/nendoroido/pages/47.html)
- [한국 DCInside 가품 판별 가이드](https://gall.dcinside.com/mgallery/board/view/?id=nendoroid&no=723260)
- [Reddit r/Nendoroid](https://www.reddit.com/r/Nendoroid/)
- [MyFigureCollection 비교·리뷰 글](https://myfigurecollection.net/): 사례 발견과 사람 검토에 사용하며 권리 미확인 이미지는 링크 전용으로 유지

# 진품·가품 판정 평가 자료

## 이 폴더의 역할

FigSignal의 모델과 프롬프트가 실제로 얼마나 안전한지 재현 가능하게 측정하는 **고정 평가셋**을 관리한다. `authenticity/`가 판별 지식과 학습 후보를 모으는 공간이라면, 이 폴더는 학습에 절대 섞지 않는 시험 문제와 실행 결과만 보관한다.

현재는 평가 구조만 준비됐으며 `cases.csv`에 통과 사례가 0건이다. 따라서 지금의 서비스 정확도, 정밀도, 재현율은 아직 측정할 수 없다.

## 파일

- `cases.csv`: 실물 단위 정답, 판본, 권리, 검수 상태, 데이터 분할을 기록하는 평가 사례 목록
- `pilot_products.csv`: 첫 평가 대상으로 고정한 5개 제품과 제품별 수집 목표
- `runs.csv`: 모델·프롬프트·기준 버전별 평가 실행 결과
- `photo_contribution_consent.md`: 프로젝트가 직접 사진을 받을 때 확인할 동의 항목
- `scripts/evaluate-authenticity-results.mjs`: holdout 사례와 JSONL 예측을 결합해 안전 지표를 계산하는 도구

## 정답 편입 조건

1. 제품 번호와 정확한 발매판·재판이 확인되어야 한다.
2. 한 실물을 묶는 `specimen_id`가 있어야 하며, 같은 실물이 학습·검증·평가에 나뉘면 안 된다.
3. 정품은 공식 판매처 구매 이력 또는 제조사·유통사 확인처럼 독립적인 출처가 있어야 한다.
4. 가품은 제조사 공식 확인 사례이거나, 출처가 추적되는 실물을 2명 이상이 정해진 기준으로 검수해야 한다.
5. 사진은 `cleared_training` 또는 평가 범위를 명시한 `project_owned`여야 한다.
6. `review_status=approved`, `split=holdout`, `eligible=true`를 모두 충족해야 실제 지표에 포함된다.
7. 질문 글, 판매자 주장, 가격, 생산국, 스티커 하나만으로 정답을 만들지 않는다.

## 핵심 지표

- `counterfeitFalseNegativeRate`: 확정 가품을 `뚜렷한 위험 신호 미확인`으로 보낸 비율. 가장 중요한 안전 지표다.
- `counterfeitAlertRecall`: 확정 가품을 `판정이 애매함` 또는 `가품 의심`으로 경고한 비율
- `authenticFalsePositiveRate`: 확정 정품을 `가품 의심`으로 보낸 비율
- `lowRiskPrecision`: `뚜렷한 위험 신호 미확인` 결과 중 실제 정품의 비율
- `abstentionRate`: 사진 부족으로 판정을 보류한 비율

제품 전체 평균만 보지 않고 제품·판본·촬영 부위별로 같은 지표를 함께 본다. 특히 새 모델이 평균 점수를 높이면서 특정 제품의 가품을 놓치는지 확인한다.

서비스 임계값은 `명확한 비정상 신호 1개 이상 → counterfeit_suspected`다. 제품별 비교 사례가 없다는 사실만으로 보류하지 않으며, 명확한 신호가 없고 사진이 부족할 때만 `insufficient_photos`를 사용한다. 평가는 이 고재현율 경보 정책의 가품 거짓 음성 감소와 정품 오경보 증가를 함께 측정해야 한다.

## 첫 파일럿 목표

`pilot_products.csv`의 5개 제품별로 권리가 확보된 정품 실물 50개와 가품 실물 50개를 장기 목표로 둔다. 한 실물에서 여러 장을 찍어도 사례 수는 1개로 센다. 최소한 다음 조건을 만족하기 전에는 서비스에 정확도 숫자를 표시하지 않는다.

- 두 정답 클래스와 모든 파일럿 제품이 평가셋에 포함됨
- 평가셋과 학습셋 사이의 실물·근접 중복 검사가 끝남
- 가품 거짓 음성률과 95% 신뢰구간이 계산됨
- 제품별 실패 사례를 사람이 재검토함
- 모델, 프롬프트, 도메인 기준, 참조 팩 버전이 실행 기록에 고정됨

## 실행 형식

예측 파일은 한 줄에 하나의 JSON 객체를 둔다.

```json
{"evaluationCaseId":"EVAL-00001","verdict":"needs_review"}
```

```bash
node scripts/evaluate-authenticity-results.mjs research/evaluation/cases.csv predictions.jsonl
```

허용 판정은 `no_obvious_risk_signals`, `needs_review`, `counterfeit_suspected`, `insufficient_photos` 네 가지다.

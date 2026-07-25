# FigSignal service design note

Last updated: 2026-07-17

## Core position

FigSignal should not start as a definitive "authentic/fake fine-tuned model" service. Start with a system that stores reference data, review criteria, user submissions, model outputs, and human feedback outside the model.

The model can be replaced later. Fine-tuned weights generally cannot be moved directly to a different model family or provider, but the original images, labels, review criteria, evaluation sets, prompts, and judgment records can be reused to train or evaluate the next model.

## Recommended user flow

1. The user selects product name, product number, edition, and release/re-release when known.
2. The service requests 6 to 8 required photos:
   - box front
   - box back
   - box bottom
   - full figure front
   - full figure back
   - face close-up
   - paint boundary/detail close-up
   - copyright/base/joint close-up
3. A multimodal model extracts structured signals:
   - manufacturer and copyright OCR
   - logo, sticker, hologram, and serial placement
   - face sculpt, eye paint, mouth paint, and blush alignment
   - parts list, joints, stands, and accessory fit
   - box print color, font, spacing, typo, and layout differences
   - deviations from verified reference photos
4. The service compares these signals with product-specific reference packs.
5. The result is shown as a risk report, not as a final certificate.

## Output labels

Use conservative user-facing labels:

- `low_risk_signals`: 위험 신호 낮음
- `more_photos_needed`: 추가 사진 필요
- `suspicious_signals_found`: 위조 의심 신호 발견
- `expert_review_recommended`: 전문가 확인 권장
- `insufficient_evidence`: 판정 근거 부족

Avoid showing "authentic" or "fake" as a final claim unless there is strong independent evidence and the service policy allows it.

## Data model

Store data by transaction or physical-item case, not only by image.

Recommended case fields:

- `case_id`
- `product_name`
- `product_number`
- `manufacturer`
- `edition`
- `release_period`
- `claim_status`: `authentic`, `confirmed_counterfeit`, `uncertain`, `mixed_parts`, or `service_unverified`
- `evidence_level`: `official_confirmed`, `expert_confirmed`, `side_by_side_reviewed`, `community_claim`, `claim_only`
- `review_basis`
- `reviewer_id`
- `reviewer_count`
- `model_provider`
- `model_name`
- `prompt_version`
- `reference_pack_version`
- `criteria_version`
- `evaluation_set_version`
- `created_at`
- `reviewed_at`
- `source_kind`
- `source_url`
- `source_anonymized_id`
- `user_consent_for_training`

Recommended image fields:

- `image_id`
- `case_id`
- `capture_role`: box_front, box_back, box_bottom, figure_front, figure_back, face_closeup, paint_detail, base_copyright, joint_detail, accessory_detail, comparison_composite, other
- `storage_uri`
- `original_url`
- `image_hash`
- `perceptual_hash`
- `rights_status`
- `training_eligible`
- `service_data_eligible`
- `redaction_status`
- `uploaded_at`

Recommended finding fields:

- `finding_id`
- `case_id`
- `image_id`
- `signal_type`: OCR, logo, sticker, sculpt, paint, joint, box_print, accessory, reference_mismatch
- `severity`: low, medium, high
- `observed_text`
- `expected_text`
- `location`
- `confidence`
- `model_output_raw_id`
- `reviewer_decision`

## Storage architecture

For a Cloudflare-style beta:

- Private R2 bucket: original images and redacted image variants
- D1 database: products, cases, images, findings, reviews, prompts, model runs, user feedback
- AI provider adapter: Gemini, Workers AI, OpenAI, local model, or future custom model behind one interface
- Reference packs: product-specific verified reference images, expected text, known bootleg warnings, and review checklist
- Output: evidence-backed risk report, not a certificate

Every model run should store:

- `model_provider`
- `model_name`
- `prompt_version`
- `criteria_version`
- `reference_pack_version`
- `input_image_ids`
- `output_json`
- `created_at`

## Initial implementation scope

Build the first version around:

1. Six-photo upload
2. Required-angle validation
3. Free or low-cost multimodal analysis
4. Product reference comparison
5. Risk signal report
6. User feedback and reviewer correction storage

Do not fine-tune first. Begin with a general multimodal model plus reference retrieval. Fine-tuning before collecting reliable product-specific examples can make the model learn background, camera quality, marketplace watermarks, or seller patterns instead of authenticity signals.

## Training strategy

After enough reviewed cases are collected, train and evaluate product-specific models.

Pilot target:

- 5 to 10 popular products
- 50 to 100 authentic cases per product
- 50 to 100 confirmed counterfeit cases per product where possible
- separate evaluation set from new sellers and different shooting environments

Later target:

- hundreds of reviewed cases per product
- human-reviewed region labels for comparison composites
- fixed test set for model replacement checks

For model portability, prefer an image embedding or classifier pipeline over tuning a large dialogue model directly:

- ViT-style image classifier for narrow product-specific classification
- SigLIP-style embedding model plus small classifier or similarity search
- multimodal LLM for OCR, structured extraction, and report wording

## Model replacement policy

Assets that survive model replacement:

- original images and labels
- product-specific review criteria
- reference packs
- user feedback and expert reviews
- fixed evaluation sets
- prompt intent and business rules

Assets that usually need recomputation or retraining:

- image embeddings
- provider-specific output calibration
- fine-tuned weights
- model-specific prompts

Before switching models, run old and new models on the same fixed evaluation set. The most important regression metric is the false-negative rate: confirmed counterfeits that the model reports as low risk.

## Service-safe prompt template

Use this as the first analysis prompt skeleton:

```text
You are an authenticity risk-analysis assistant for Nendoroid figures.

Do not declare the item authentic or counterfeit. Analyze visible risk signals only.

Product:
- Name: {{product_name}}
- Product number: {{product_number}}
- Edition/release: {{edition}}

Images:
- {{image_role_list}}

Reference data available:
- Expected manufacturer/copyright text: {{expected_text}}
- Expected logos/stickers: {{expected_logos}}
- Known official bootleg warnings: {{known_bootleg_warnings}}
- Reference photo notes: {{reference_notes}}

Return strict JSON with:
- missing_required_photos: string[]
- observed_ocr: object[]
- packaging_signals: object[]
- figure_signals: object[]
- parts_and_joint_signals: object[]
- reference_mismatches: object[]
- privacy_or_document_risks: string[]
- overall_risk_label: one of low_risk_signals, more_photos_needed, suspicious_signals_found, expert_review_recommended, insufficient_evidence
- user_facing_summary_ko: string
- reviewer_notes: string

Rules:
- If evidence is weak, choose more_photos_needed or insufficient_evidence.
- If a photo is blurry, cropped, filtered, or too dark, record it.
- Do not rely on price, seller country, or marketplace alone.
- Do not use missing stickers as proof of counterfeit.
- Do not treat "MADE IN CHINA" as proof of counterfeit.
- Do not include personal information from receipts, addresses, or usernames.
```

## Safety rules

- Do not call a case counterfeit from a community claim alone.
- Do not use marketplace dispute posts as image-training ground truth unless independent visual evidence is added.
- Do not store names, addresses, receipts, usernames, or seller identities in model-visible text.
- Do not help users forge manufacturer or third-party verification.
- Keep service workflow data separate from supervised training data.
- Keep a takedown and correction path for sourced community material.

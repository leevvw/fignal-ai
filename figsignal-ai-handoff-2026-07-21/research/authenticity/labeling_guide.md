# Labeling and model-use guide

## Label hierarchy

1. `official_confirmed`: strongest positive metadata. Manufacturer warning pages may contain a bootleg-only overview and composite official-vs-bootleg comparisons.
2. `side_by_side_author_asserted`: high-value comparison candidates. Manually determine which side/object is authentic before cropping.
3. `community_catalog_asserted` / `author_asserted`: weak positive candidates requiring a second source or expert review.
4. `unreviewed_community_question`: not a label. Keep in the review queue.
5. `community_reference`: general guides or discussions; exclude from supervised image training.

## Do not turn comparison composites into a single counterfeit label

Many official and community comparison images contain authentic and counterfeit objects in the same frame. Keep them as `comparison` until a reviewer records regions or crops with an explicit `object_role`. Never label the full composite as counterfeit-only.

## Product-specific evidence beats global shortcuts

Apply the evidence hierarchy and product-identification workflow in [`visual_inspection_guide.md`](visual_inspection_guide.md). Reviewed official product features are recorded in [`official_feature_observations.csv`](official_feature_observations.csv); each row is scoped to the exact product or official-page edition and must not be promoted into a global Nendoroid rule.

Useful evidence fields include packaging layout and print quality, missing or altered manufacturer/licensor logos, copyright text on the base, neck/joint construction, smile marks on joints, paint alignment, surface finish, mold seams, blister rigidity, and accessory/part fit.

The following are not universal rules:

- Missing license sticker does not prove counterfeit; stickers vary by product, release, and distribution region.
- `MADE IN CHINA` does not prove counterfeit; many authentic Nendoroids are manufactured in China.
- Low price, overseas shipping, a missing box, or a marketplace seller are risk signals, not visual ground truth.
- Older releases can use different stands, back holes, neck systems, tapes, and packaging.
- Genuine QC defects can resemble counterfeit paint or assembly flaws.

## Recommended review record

For each physical item, capture: product number, release/re-release, purchase channel, box front/back/both sides/top/bottom, seals and stickers, blister, full figure front/back/sides, base copyright, neck and limb joints, faceplate underside, accessories, close-up paint/mold defects, and the independent evidence used for the final label.

Follow [`photo_capture_protocol.md`](photo_capture_protocol.md) for view names, same-specimen continuity, privacy masking, and recapture criteria.

Use `counterfeit`, `authentic`, `uncertain`, or `mixed_parts`. Record reviewer count and disagreement. Keep seller identity and unrelated personal information out of the training set.

## Train/validation/test split

Split by product number and physical specimen, not by image. Near-duplicate crops and multiple angles of the same item must stay in one split. Also group repeated URLs with `unique_image_manifest.csv` so the same image cannot leak across splits.

Collect genuine physical-photo counterparts for the same products and angles. Do not use only polished official renders as negatives: a model will otherwise learn photography style, background, or resolution instead of authenticity.

## Rights and provenance

Follow [`source_rights_policy.md`](source_rights_policy.md). This package intentionally does not download third-party images. `unknown_link_only` means the source page URL and original research notes may be stored, but the image must not be fetched, rendered through a proxy, cached, sent to an external model, or used for training.

Before training, document the actual rights holder, image license or written permission, original source URL, retrieval date, allowed purpose, allowed transformations, model-training scope, takedown process, and required attribution. Re-check links because community posts can be edited or removed. Only `cleared_training` or a `project_owned` record whose consent includes model training may enter an image split.

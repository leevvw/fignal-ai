# Nendoroid counterfeit dataset summary

Collected and normalized for FigSignal research use.

## Counts

- Total source records: 1,008
- Counterfeit candidates: 109
  - Manufacturer-confirmed: 41
  - Japanese community catalog: 51
  - Detailed comparison cases: 8
  - Author-asserted counterfeit cases: 9
- Training seed: 49 cases, 424 image references
- Total image references: 1,100
- Normalized unique image URLs: 1,072
- Review queue: 874 records
- Region split:
  - Korea: 522
  - Japan: 54
  - Overseas: 390
  - Official global sources: 41

## Main Files

- [README and data description](README.md)
- [Counterfeit candidate cases, 109 rows](candidate_counterfeit_cases.csv)
- [Training seed cases, 49 rows](training_seed_cases.csv)
- [Training seed image URLs, 424 rows](training_seed_images.csv)
- [All source records CSV](cases.csv)
- [All source records JSONL](cases.jsonl)
- [Deduplicated image URL manifest](unique_image_manifest.csv)
- [Review queue](review_queue.csv)
- [Labeling and split guide](labeling_guide.md)

## Related Research

- [FigSignal service design note](../service/figsignal_service_design.md)
- [Service workflow cases](../service/cases/README.md)

## Primary Source Families

- [Good Smile bootleg guidance](https://support.goodsmile.com/hc/en-us/articles/14951135720345-Bootleg-information)
- [Good Smile historical product-level bootleg listing](https://partner.goodsmile.info/support/eng/fake/listing/)
- [Japanese Nendoroid community bootleg catalog](https://w.atwiki.jp/nendoroido/pages/47.html)
- [Korean Nendoroid gallery guide](https://gall.dcinside.com/mgallery/board/view/?id=nendoroid&no=723260)
- Reddit and MyFigureCollection comparison posts

## Important Cautions

This package does not redistribute third-party images. Image rights are not confirmed, so the dataset stores URLs and metadata only.

Some official comparison images contain authentic and counterfeit figures in the same image. Do not train the full image as `counterfeit`. A reviewer must identify the role of each side or crop before supervised training.

Do not use a single universal feature as a final rule. Good Smile guidance and community review patterns both show that sticker presence, manufacturing country, box variation, and release timing can differ between legitimate releases.

Community claims, marketplace dispute posts, and unresolved authenticity questions are useful for product workflow and review discovery, but they are not confirmed training labels.

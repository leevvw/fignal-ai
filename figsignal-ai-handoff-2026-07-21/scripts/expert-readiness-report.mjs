import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { extractCatalogProductsFromTs, parseCsv } from "./import-counterfeit-dataset.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readJson(relativePath) {
  return JSON.parse(await fs.readFile(path.join(projectRoot, relativePath), "utf8"));
}

async function readCsv(relativePath) {
  return parseCsv(await fs.readFile(path.join(projectRoot, relativePath), "utf8"));
}

function percent(numerator, denominator) {
  return denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
}

export async function buildExpertReadinessReport() {
  const [generatedCatalog, catalogSource, evidenceDataset, researchSummary, imageManifest, evaluationCases, pilotProducts] = await Promise.all([
    readJson("app/data/nendoroids-catalog.generated.json"),
    fs.readFile(path.join(projectRoot, "app/catalog.ts"), "utf8"),
    readJson("app/data/counterfeit-evidence.generated.json"),
    readJson("research/authenticity/summary.json"),
    readCsv("research/authenticity/image_manifest.csv"),
    readCsv("research/evaluation/cases.csv"),
    readCsv("research/evaluation/pilot_products.csv"),
  ]);
  const catalog = [
    ...extractCatalogProductsFromTs(catalogSource, "catalog.ts"),
    ...generatedCatalog,
  ].filter((product, index, products) => products.findIndex((candidate) => candidate.id === product.id) === index);

  const registeredCases = evidenceDataset.cases.filter((item) => item.registrationStatus === "registered");
  const productsWithRegisteredEvidence = new Set(registeredCases.map((item) => item.productId));
  const rightsEligibleImages = imageManifest.filter((item) => ["cleared_training", "project_owned"].includes(item.rights_status));
  const eligibleEvaluationCases = evaluationCases.filter((item) => item.eligible === "true" && item.split === "holdout");
  const eligibleAuthentic = eligibleEvaluationCases.filter((item) => item.ground_truth === "authentic");
  const eligibleCounterfeit = eligibleEvaluationCases.filter((item) => item.ground_truth === "counterfeit");
  const evaluationProducts = new Set(eligibleEvaluationCases.map((item) => item.product_id));
  const pilotProductsComplete = pilotProducts.filter(
    (item) => Number(item.current_eligible_authentic) >= Number(item.target_authentic_specimens)
      && Number(item.current_eligible_counterfeit) >= Number(item.target_counterfeit_specimens),
  );

  const gates = {
    rightsClearedTrainingOrEvaluationImages: rightsEligibleImages.length > 0,
    bothGroundTruthClassesPresent: eligibleAuthentic.length > 0 && eligibleCounterfeit.length > 0,
    allPilotProductsRepresented: pilotProducts.every((item) => evaluationProducts.has(item.product_id)),
    pilotCollectionTargetsMet: pilotProductsComplete.length === pilotProducts.length,
    measurableAccuracy: eligibleEvaluationCases.length > 0,
  };

  return {
    generatedAt: new Date().toISOString(),
    catalog: {
      productCount: catalog.length,
      productsWithRegisteredEvidence: productsWithRegisteredEvidence.size,
      registeredEvidenceCoveragePercent: percent(productsWithRegisteredEvidence.size, catalog.length),
    },
    researchCorpus: {
      sourceCaseCount: researchSummary.case_count,
      officialConfirmedSourceCount: researchSummary.by_label_strength?.official_confirmed ?? 0,
      unreviewedQuestionCount: researchSummary.by_label_strength?.unreviewed_community_question ?? 0,
      registeredEvidenceCaseCount: registeredCases.length,
      externalImageReferenceCount: imageManifest.length,
      rightsEligibleImageCount: rightsEligibleImages.length,
    },
    holdoutEvaluation: {
      eligibleCaseCount: eligibleEvaluationCases.length,
      authenticCount: eligibleAuthentic.length,
      counterfeitCount: eligibleCounterfeit.length,
      representedProductCount: evaluationProducts.size,
      accuracyStatus: eligibleEvaluationCases.length > 0 ? "measurable" : "not_measurable",
    },
    pilot: {
      targetProductCount: pilotProducts.length,
      completedProductCount: pilotProductsComplete.length,
    },
    gates,
    releaseReady: Object.values(gates).every(Boolean),
  };
}

async function main() {
  const report = await buildExpertReadinessReport();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (process.argv.includes("--require-release") && !report.releaseReady) process.exitCode = 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

import assert from "node:assert/strict";
import test from "node:test";

import { buildExpertReadinessReport } from "./expert-readiness-report.mjs";

test("readiness report refuses to invent accuracy before a holdout set exists", async () => {
  const report = await buildExpertReadinessReport();
  assert.equal(report.holdoutEvaluation.accuracyStatus, "not_measurable");
  assert.equal(report.holdoutEvaluation.eligibleCaseCount, 0);
  assert.equal(report.researchCorpus.rightsEligibleImageCount, 0);
  assert.equal(report.releaseReady, false);
});

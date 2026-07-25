import {
  runGeminiModelObservationLiveSmoke,
} from "./lib/gemini-model-observation-live-smoke.mjs";

const result = await runGeminiModelObservationLiveSmoke();
process.exitCode = result.exitCode;

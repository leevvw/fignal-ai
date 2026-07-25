import { runPhotoEvaluationCli } from "./lib/gemini-photo-evaluation.mjs";

process.exitCode = await runPhotoEvaluationCli({
  argv: process.argv.slice(2),
  env: process.env,
});

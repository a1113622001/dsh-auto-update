import { parseVersion, helperScriptPath, npmPrefixForInstall, isNewerVersion } from "../lib/updater.js";

// Real npm pack --json output shape (fields trimmed) — exercises the parse branch.
const out =
  '[{"id":"@deepseek-ai/dsh@0.1.0-rc.6","name":"@deepseek-ai/dsh","version":"0.1.0-rc.6","filename":"deepseek-ai-dsh-0.1.0-rc.6.tgz","entryCount":20}]';
const parsed = JSON.parse(out.trim());
const filename =
  Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0]?.filename === "string"
    ? parsed[0].filename
    : null;
console.log("filename parsed =", filename, "| valid:", filename === "deepseek-ai-dsh-0.1.0-rc.6.tgz");
console.log("parseVersion rc.6 ok:", JSON.stringify(parseVersion("0.1.0-rc.6")));
console.log(
  "prefix for install:",
  npmPrefixForInstall("C:/Users/baiyec/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh"),
);
console.log("helper path:", helperScriptPath());
console.log("isNewer 0.1.0-rc.7 > 0.1.0-rc.6:", isNewerVersion("0.1.0-rc.7", "0.1.0-rc.6"));

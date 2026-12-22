// Writes latest.json, the file the in-app update reads, for the installer
// that "npx tauri build" just made and signed.
//
//   node scripts/make-latest-json.mjs <notes file> [output]
//
// The notes file holds the text 設定 › 更新 shows (plain text, Traditional
// Chinese). The installer must be uploaded to the GitHub release v<version>
// under its built name; latest.json then goes on the "updates" branch.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "Shi9870/PomoChibi";

export function installerName(version) {
  return `PomoChibi_${version}_x64-setup.exe`;
}

export function latestJson({ version, notes, signature, date = new Date() }) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`not a version: ${version}`);
  if (!notes.trim()) throw new Error("the release notes are empty");
  if (!/^[A-Za-z0-9+/=]+$/.test(signature.trim())) throw new Error("the signature is not the .sig file's text");
  const platform = {
    signature: signature.trim(),
    url: `https://github.com/${REPO}/releases/download/v${version}/${installerName(version)}`,
  };
  return {
    version,
    notes: notes.trim(),
    pub_date: date.toISOString().replace(/\.\d+Z$/, "Z"),
    platforms: { "windows-x86_64": platform, "windows-x86_64-nsis": platform },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [notesFile, output = "latest.json"] = process.argv.slice(2);
  if (!notesFile) {
    console.error("usage: node scripts/make-latest-json.mjs <notes file> [output]");
    process.exit(2);
  }
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const sigFile = join(root, ".tools/cargo-target/release/bundle/nsis", `${installerName(version)}.sig`);
  if (!existsSync(sigFile)) throw new Error(`no signature at ${sigFile}: build with TAURI_SIGNING_PRIVATE_KEY set`);
  const json = latestJson({ version, notes: readFileSync(notesFile, "utf8"), signature: readFileSync(sigFile, "utf8") });
  writeFileSync(output, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`wrote ${output} for ${version}: ${json.platforms["windows-x86_64"].url}`);
}

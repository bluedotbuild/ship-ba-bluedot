// Genera src/engine/promptTexts.generated.ts desde prompts/*.md (la fuente de verdad).
// Así el server no lee archivos en runtime (en serverless las rutas de fs no son confiables).
// Correr con `npm run gen:prompts` después de editar un prompt; un test verifica que no se desincronicen.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = { PANEL_SYSTEM: "panel.system.md", BASELINE_SYSTEM: "baseline.system.md", CAREGIVER_SYSTEM: "caregiver.system.md" };
const lines = [
  "// ARCHIVO GENERADO por scripts/gen-prompts.mjs desde prompts/*.md. No editar a mano: editá el .md y corré `npm run gen:prompts`.",
  "",
];
for (const [name, file] of Object.entries(files)) {
  lines.push(`export const ${name} = ${JSON.stringify(readFileSync(join(root, "prompts", file), "utf8"))};`, "");
}
writeFileSync(join(root, "src/engine/promptTexts.generated.ts"), lines.join("\n"));
console.log("prompts → src/engine/promptTexts.generated.ts");

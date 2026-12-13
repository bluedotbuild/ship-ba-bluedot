import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { TokenUsage } from "../src/core/types";
import { claudeCliModel } from "./llm";

/**
 * Proveedor "claude-cli": usa el CLI `claude` instalado localmente, con la sesión (suscripción)
 * del usuario. Sin API key en este repo. Solo servidor.
 *
 * Corre aislado: sin herramientas, sin MCP, sin settings ni CLAUDE.md del proyecto, sin guardar sesión.
 */

let cliCwd: string | null = null;
/** Carpeta temporal vacía donde corre el CLI (sin CLAUDE.md ni settings de ningún proyecto). Se crea al primer uso. */
function cliCwdDir(): string {
  cliCwd ??= mkdtempSync(join(tmpdir(), "mai-demo-cli-"));
  return cliCwd;
}
const TIMEOUT_MS = Number(process.env.CLAUDE_CLI_TIMEOUT_MS ?? 120_000);


const CliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
    })
    .optional(),
});

export type CliStructured = { raw: unknown; usage?: TokenUsage };

export async function claudeCliStructured(schema: z.ZodType, system: string, prompt: string): Promise<CliStructured> {
  // El validador del CLI no conoce el meta-esquema 2020-12: generamos draft-07 sin la clave $schema.
  const { $schema: _meta, ...schemaBody } = z.toJSONSchema(schema, { target: "draft-7" });
  const jsonSchema = JSON.stringify(schemaBody);
  const args = [
    "-p",
    "--output-format",
    "json",
    "--system-prompt",
    system,
    "--json-schema",
    jsonSchema,
    "--model",
    claudeCliModel(),
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
  ];

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_CLI_BIN?.trim() || "claude", args, {
      cwd: cliCwdDir(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`claude CLI superó ${TIMEOUT_MS} ms`));
    }, TIMEOUT_MS);
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`No se pudo ejecutar el CLI de claude: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) reject(new Error(`claude CLI salió con código ${code}: ${err.trim().slice(0, 500)}`));
      else resolve(out);
    });
    // El mensaje de usuario va por stdin para no chocar con límites de largo de argumentos.
    child.stdin.end(prompt);
  });

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stdout);
  } catch {
    throw new Error(`Respuesta del CLI no es JSON: ${stdout.slice(0, 300)}`);
  }
  const res = CliResultSchema.parse(parsedJson);
  if (res.is_error) {
    const extra = parsedJson as { subtype?: unknown; errors?: unknown; api_error_status?: unknown; terminal_reason?: unknown };
    const detail = JSON.stringify({
      subtype: extra.subtype,
      terminal_reason: extra.terminal_reason,
      api_error_status: extra.api_error_status,
      errors: extra.errors,
    });
    throw new Error(`claude CLI devolvió error: ${(res.result ?? "").slice(0, 300)} ${detail.slice(0, 600)}`);
  }

  let raw: unknown = res.structured_output;
  if (raw === undefined && res.result) {
    try {
      raw = JSON.parse(res.result);
    } catch {
      throw new Error("El CLI no devolvió salida estructurada.");
    }
  }

  const u = res.usage;
  const input = (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
  const usage: TokenUsage | undefined = u
    ? { inputTokens: input, outputTokens: u.output_tokens, totalTokens: input + (u.output_tokens ?? 0) }
    : undefined;
  return { raw, usage };
}

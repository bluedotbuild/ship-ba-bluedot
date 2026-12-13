/**
 * Cliente real sobre AI SDK 7: salida estructurada con el JSON schema derivado del catálogo.
 *
 * Temperatura: se pide 0 cuando el modelo la acepta. Los Claude actuales (Opus/Sonnet/Haiku 5.x,
 * Opus 4.7+) rechazan `temperature` y en Claude Code no aplica: ahí el determinismo lo dan la
 * salida estructurada, el validador y el cache (las specs se generan una vez y se reusan).
 */
import { generateText, jsonSchema, type LanguageModel, Output } from 'ai'
import { llmJsonSchema } from '../../src/catalog/spec'
import { buildUserPrompt, SYSTEM_PROMPT } from '../../src/llm/prompt'
import type { LLMClient, LLMResult, SpecRequest } from '../../src/llm/types'

const NO_TEMPERATURE = /(^|[/:])(opus|sonnet|haiku|fable|mythos)$|claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[78])/

export class AiSdkClient implements LLMClient {
  private readonly schema = jsonSchema(llmJsonSchema())
  constructor(
    readonly id: string,
    /** Una instancia por llamada: cada spec es una conversación nueva (sin estado compartido). */
    private readonly makeModel: () => LanguageModel,
    private readonly opts: { temperature?: number; timeoutMs?: number } = {},
  ) {}

  async generate(req: SpecRequest): Promise<LLMResult> {
    const supportsTemperature = !this.id.startsWith('claude-code:') && !NO_TEMPERATURE.test(this.id)
    const result = await generateText({
      model: this.makeModel(),
      system: SYSTEM_PROMPT,
      prompt: buildUserPrompt(req),
      output: Output.object({ schema: this.schema }),
      ...(supportsTemperature ? { temperature: this.opts.temperature ?? 0 } : {}),
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(this.opts.timeoutMs ?? 180_000),
    })
    return {
      output: result.output,
      usage: { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens },
    }
  }
}

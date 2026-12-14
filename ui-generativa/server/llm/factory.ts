/**
 * Construye un LLMClient a partir de "proveedor:modelo".
 *
 *   mock                        determinístico, sin red
 *   mock:faults                 idem, con errores inyectados para ver reintentos/fallback
 *   claude-code:<modelo>        tu sesión local de Claude Code (suscripción). Ej.: claude-code:opus
 *   anthropic:<modelo>          API de Anthropic (API_KEY o ANTHROPIC_API_KEY). Ej.: anthropic:claude-opus-5-5
 *   gateway:<prov/modelo>       Vercel AI Gateway (AI_GATEWAY_API_KEY). Ej.: gateway:anthropic/claude-sonnet-5-5
 *
 * Por env: LLM_PROVIDER + LLM_MODEL (o LLM_PROVIDER ya con ":modelo").
 */
import { MockClient } from '../../src/llm/mockClient'
import type { LLMClient } from '../../src/llm/types'
import { AiSdkClient } from './aiSdkClient'

export const DEFAULT_MODELS: Record<string, string> = {
  // Alias de Claude Code: hoy resuelve a Claude Opus 5.5 (el más nuevo de la línea Opus).
  'claude-code': 'opus',
  anthropic: 'claude-opus-5-5',
  gateway: 'anthropic/claude-opus-5-5',
}

export function clientIdFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  // Demo archivada: LLM apagado por defecto (solo se reactiva con LLM_DISABLED=0).
  if (env.LLM_DISABLED?.trim() !== '0') return 'mock'
  const provider = (env.LLM_PROVIDER || 'mock').trim()
  if (provider.includes(':') || provider === 'mock') return provider
  return `${provider}:${env.LLM_MODEL || DEFAULT_MODELS[provider] || ''}`
}

export async function createClient(id: string, env: NodeJS.ProcessEnv = process.env): Promise<LLMClient> {
  const [provider, ...rest] = id.split(':')
  const model = rest.join(':')
  switch (provider) {
    case 'mock':
      return new MockClient(model === 'faults' ? 'demo' : 'none')
    case 'claude-code': {
      // Import dinámico: solo se carga (y spawnea Claude Code) si se usa.
      const { claudeCode } = await import('ai-sdk-provider-claude-code')
      const m = model || DEFAULT_MODELS['claude-code']!
      return new AiSdkClient(
        `claude-code:${m}`,
        // Instancia nueva por llamada: el provider guarda el session_id y con
        // persistSession=false la 2da llamada fallaría intentando retomar la sesión.
        () => claudeCode(m, {
          tools: [], // sin herramientas: solo genera la spec
          persistSession: false,
          strictMcpConfig: true, // no cargar MCPs del usuario
          ...(env.LLM_EFFORT ? { effort: env.LLM_EFFORT as 'low' | 'medium' | 'high' } : {}),
        }),
      )
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic')
      const m = model || DEFAULT_MODELS.anthropic!
      const anthropic = createAnthropic(env.API_KEY ? { apiKey: env.API_KEY } : {})
      return new AiSdkClient(`anthropic:${m}`, () => anthropic(m))
    }
    case 'gateway': {
      const { createGateway } = await import('@ai-sdk/gateway')
      const m = model || DEFAULT_MODELS.gateway!
      const gateway = createGateway(env.AI_GATEWAY_API_KEY ? { apiKey: env.AI_GATEWAY_API_KEY } : {})
      return new AiSdkClient(`gateway:${m}`, () => gateway(m))
    }
    default:
      throw new Error(`Proveedor desconocido "${provider}". Usá mock | claude-code | anthropic | gateway`)
  }
}

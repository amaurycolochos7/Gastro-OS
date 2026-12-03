// Llamada a OpenAI del bot conversacional. Solo servidor.
// Entorno: OPENAI_API_KEY (la misma del dictado del POS) y opcional OPENAI_BOT_MODEL (por defecto gpt-4.1-mini).
import type { ModelCall } from './types'

const TIMEOUT_MS = 25_000

export const aiConfigured = () => Boolean(process.env.OPENAI_API_KEY?.trim())

export function openAiModel(): ModelCall | null {
    const key = process.env.OPENAI_API_KEY?.trim()
    if (!key) return null
    const model = process.env.OPENAI_BOT_MODEL?.trim() || 'gpt-4.1-mini'
    return async (messages, schema) => {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model,
                temperature: 0.3,
                max_tokens: 500,
                messages,
                response_format: { type: 'json_schema', json_schema: { name: 'turno', strict: true, schema } },
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
        if (!res.ok) throw new Error(`OpenAI ${res.status}`)
        const data = await res.json() as { choices?: { message?: { content?: string | null; refusal?: string | null } }[]; usage?: { total_tokens?: number } }
        const content = data.choices?.[0]?.message?.content
        if (!content) throw new Error('OpenAI sin contenido')
        return { content, tokens: data.usage?.total_tokens || 0 }
    }
}

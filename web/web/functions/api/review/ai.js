import Anthropic from "@anthropic-ai/sdk"
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod"
import { z } from "zod"
import { json } from "../../_lib/auth.js"
import { countCall, loadUsage, overLimitFor, saveUsage, usageCost } from "../../_lib/aiUsage.js"
import { ensureSchema, getMeta, readJson, setMeta } from "../../_lib/db.js"

/**
 * Asks Claude for a short reading of a weekly review or a month close. The app sends only an
 * aggregated summary (totals per category, purchase counts, a few one-off purchases): never the
 * movements themselves. Answers are cached per review, so reopening one costs nothing.
 */

export const LIMITS = { perDay: 10, perMonth: 30, usdPerMonth: 0.2 }
const FEATURE = "ai_usage_review"
const MAX_SUMMARY_CHARS = 8000

const Reading = z.object({
  lectura: z.string().describe("Lectura de 3 a 5 frases: si fue bien o mal frente al tope y a lo habitual, y por qué (qué categorías, más veces o más caro, qué días)."),
  sugerencias: z
    .array(
      z.object({
        texto: z.string().describe("Una acción concreta y medible para la próxima semana o el próximo mes"),
        ahorroEstimado: z.number().nullable().describe("Euros que ahorraría al mes, o null si no se puede estimar"),
      }),
    )
    .describe("Exactamente dos sugerencias"),
})

const INSTRUCTIONS = `Eres un asesor de finanzas personales directo y concreto. Analiza este resumen de gasto flexible (todo menos alquiler, recibos, suscripciones y seguros) de una persona en España.
- "motivos" compara cada categoría con lo habitual: "compras" y "ticketMedio" son [ahora, habitual]; úsalos para decir si gastó más por ir más veces o por gastar más en cada compra.
- Los importes van en euros. Habla en segunda persona, en español de España, sin rodeos ni frases genéricas.
- No inventes datos que no estén en el resumen. Si va bien, dilo y sugiere cómo mantenerlo.`

export async function onRequestPost(context) {
  const db = context.env.DB
  if (!db) return json({ error: "D1 no configurada" }, { status: 500 })
  const body = await readJson(context.request)
  const key = String(body?.key || "")
  if (!/^(week|cycle):\d{4}-\d{2}(-\d{2})?$/.test(key)) return json({ error: "Revisión no válida" }, { status: 400 })
  const summary = JSON.stringify(body?.summary ?? null)
  if (!body?.summary || summary.length > MAX_SUMMARY_CHARS) return json({ error: "Resumen no válido" }, { status: 400 })

  await ensureSchema(db)
  const cacheKey = `review_ai:${key}`
  if (!body.refresh) {
    const cached = await getMeta(db, cacheKey)
    if (cached) {
      try {
        return json({ reading: JSON.parse(cached), cached: true })
      } catch {
        // fall through and ask again
      }
    }
  }

  const apiKey = context.env.ANTHROPIC_API_KEY
  if (!apiKey) return json({ error: "Falta la clave ANTHROPIC_API_KEY en el servidor" }, { status: 503 })
  const now = new Date().toISOString()
  const month = now.slice(0, 7)
  const day = now.slice(8, 10)
  const usage = await loadUsage(db, FEATURE, month)
  const blocked = overLimitFor(usage, day, LIMITS, { plural: "lecturas", feature: "lecturas de la revisión" })
  if (blocked) return json({ error: blocked }, { status: 429 })
  countCall(usage, day)
  await saveUsage(db, FEATURE, month, usage)

  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 })
  try {
    const response = await client.messages.parse({
      model: "claude-haiku-5-5",
      max_tokens: 1500,
      output_config: { effort: "low", format: zodOutputFormat(Reading) },
      messages: [{ role: "user", content: `${INSTRUCTIONS}\n\nResumen:\n${summary}` }],
    })
    usage.input += response.usage.input_tokens
    usage.output += response.usage.output_tokens
    await saveUsage(db, FEATURE, month, usage)
    const reading = response.parsed_output
    if (response.stop_reason === "refusal" || !reading) return json({ error: "No se pudo generar la lectura" }, { status: 502 })
    await setMeta(db, cacheKey, JSON.stringify(reading))
    return json({ reading, cached: false, month: { calls: usage.scans, usd: Math.round(usageCost(usage) * 10000) / 10000 } })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return json({ error: "La clave de Anthropic no es válida" }, { status: 503 })
    if (error instanceof Anthropic.RateLimitError) return json({ error: "Demasiadas peticiones seguidas; prueba en un minuto" }, { status: 429 })
    if (error instanceof Anthropic.APIError) return json({ error: `Error al pedir la lectura (${error.status})` }, { status: 502 })
    return json({ error: "No se pudo conectar con Claude" }, { status: 502 })
  }
}

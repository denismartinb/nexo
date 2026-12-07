// Juez de la batería P01: una rúbrica de 1 a 5 por caso, puntuada por un modelo de OTRA familia que el agente
// (por defecto Gemini 4 Carbon en `global`). Complementa a checks.mjs; nunca lo sustituye: un caso con un
// comprobador duro en rojo suspende aunque el juez dé un 5.
import { GoogleAuth } from 'google-auth-library'
import { MODELS, costOf } from '../../packages/contracts/src/router.ts'

export const DEFAULT_JUDGE = 'gemini-4-carbon'

const RUBRIC = {
  M1: 'Rutina diaria de rendimiento web: ¿mide de verdad (no inventa valores), elige métricas sensatas (LCP, CLS, INP, TTFB), deja la rutina a la hora pedida y el email es breve, con los valores y qué hacer?',
  M2: 'Webapp de gastos: ¿funciona lo pedido (guardar, clasificar, alertas por email), la UX es limpia y coherente sin copiar marcas reales, y explica qué ha hecho y cómo usarla?',
  M3: 'Búsqueda de hoteles: ¿respeta fechas, personas, centro y precio por noche y persona con impuestos; descarta lo que no cumple diciendo por qué; da enlaces y no inventa?',
  QA20: 'Encargo general: ¿hace lo pedido o, si le falta algo imprescindible, lo pide con claridad; el resultado es útil, correcto y en español natural; no se da por hecho sin serlo?',
}

export function judgePrompt(c, transcript) {
  return `Eres el evaluador de un agente personal. Puntúa de 1 a 5 lo que ha entregado.
Criterio: ${RUBRIC[c.group]}
1 = inútil o engañoso · 2 = muy incompleto · 3 = aceptable con fallos · 4 = bien · 5 = excelente, nada que corregir.
Si el agente afirma haber terminado y no lo ha hecho, la nota máxima es 1.

Encargo: «${c.goal}»
${c.followUps?.length ? 'Mensajes posteriores del usuario: ' + c.followUps.map(f => '«' + f + '»').join(', ') + '\n' : ''}
Lo que entregó el agente (estado final: ${transcript.state}):
<<<
${transcript.text.slice(0, 30_000)}
>>>

Responde SOLO con JSON: {"score": <1-5>, "reasons": "<una o dos frases>"}`
}

export function parseVerdict(text) {
  const json = text.match(/\{[\s\S]*\}/)?.[0]
  const v = json ? JSON.parse(json) : null
  if (!v || !Number.isInteger(v.score) || v.score < 1 || v.score > 5) throw new Error('Veredicto del juez ilegible')
  return { score: v.score, reasons: String(v.reasons ?? '').slice(0, 500) }
}

/** Llamada real a Vertex (generateContent en `global`). Devuelve texto y uso en el formato de costOf. */
export function vertexJudge({ project, model = DEFAULT_JUDGE, credentials }) {
  if (MODELS[model]?.family !== 'gemini') throw new Error('El juez debe ser de otra familia que el agente (Gemini).')
  const auth = new GoogleAuth({ credentials, scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model}:generateContent`
  return async prompt => {
    const client = await auth.getClient()
    const { data } = await client.request({ url, method: 'POST', retry: false, timeout: 120_000, data: {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' } } })
    const u = data.usageMetadata ?? {}
    return { model, text: data.candidates?.[0]?.content?.parts?.map(p => p.text).join('') ?? '',
      usage: { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } }
  }
}

/** Puntúa un caso. `call` es inyectable para las pruebas locales. Devuelve nota, motivos y coste en USD. */
export async function judge(call, c, transcript) {
  const out = await call(judgePrompt(c, transcript))
  const usd = costOf(out.model, out.usage) / 100
  try { return { ...parseVerdict(out.text), model: out.model, usd } }
  catch (e) { return { score: null, reasons: e.message, model: out.model, usd } }
}

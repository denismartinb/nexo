import { z } from 'zod'
import { updateFicha } from '../../../packages/contracts/src/ficha.ts'
import { constraint, evaluate, matrixTable, offer } from '../extract/constraints.ts'
import { euros, nightsBetween } from '../extract/price.ts'
import { define, json } from './types.ts'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const offersInput = {
  stay: z.strictObject({ checkIn: isoDate.optional(), checkOut: isoDate.optional(), people: z.number().int().min(1).max(100),
    rooms: z.number().int().min(1).max(20).optional() }).optional()
    .describe('Fechas y personas del encargo: sirven para pasar cada precio a total, por noche y por persona.'),
  constraints: z.array(constraint).min(1).max(9).describe('Cada condición del encargo, una a una.'),
  offers: z.array(offer).min(1).max(30).describe('Las ofertas tal como constan en sus fuentes. No rellenes lo que la fuente no dice.'),
  rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()).optional().describe('Tipo de cambio a euros, solo si lo has consultado.'),
  section: z.string().regex(/^[a-z][a-z_]{0,24}$/).optional().describe('Sección de la ficha donde dejar la matriz (p. ej. hotel).'),
}

/**
 * P11 · `offers_check`: normaliza precios y comprueba cada restricción contra cada oferta.
 * La hora de consulta sale de las visitas reales de esta misión (web_fetch, web_search): una oferta con un enlace que
 * no se ha consultado no puede «cumplir». Si la ficha está en marcha, deja la matriz en la sección indicada.
 */
export const offersCheck = define(offersInput,
  'Comprueba ofertas (alojamiento, vuelo, producto) contra cada condición del encargo: normaliza el precio a total, por noche y por persona con impuestos y tasas, y devuelve una matriz cumple / no cumple / no se sabe con enlace y hora de consulta. Úsala antes de recomendar.',
  ({ offers }) => 'Comprobando ' + offers.length + (offers.length === 1 ? ' opción' : ' opciones'),
  async (ctx, input) => {
    const { stay, constraints, offers, rates, section } = input
    if (stay?.checkIn && stay.checkOut && nightsBetween(stay.checkIn, stay.checkOut) < 1)
      return { error: true, text: 'La salida debe ser posterior a la entrada.' }
    const rows = evaluate(offers, constraints, stay, ctx.visited, rates)
    const ok = rows.filter(row => row.verdict === 'cumple')
    const unknown = rows.filter(row => row.verdict === 'no se sabe')
    let written = false
    if (section) {
      const { ficha } = await ctx.store.mission()
      if (ficha?.status === 'running' && ficha.sections.some(row => row.key === section)) {
        const update = { key: section, state: ok.length ? 'done' as const : 'working' as const,
          meta: `${ok.length} de ${rows.length} cumplen`, body: matrixTable(rows, constraints) }
        await ctx.store.emit({ type: 'section.updated', section: update }, { ficha: updateFicha(ficha, update) })
        written = true
      }
    }
    return json({
      resumen: `${ok.length} cumplen todo, ${unknown.length} sin confirmar, ${rows.length - ok.length - unknown.length} descartadas.`,
      cumplen: ok.map(row => row.name),
      preciosVerificados: rows.filter(row => row.evidence?.status === 'verificado').length,
      instrucciones: 'Recomienda solo las que cumplen. De las «sin confirmar», di qué dato falta. Llama «verificado» solo al precio que aquí lo es; ' +
        'a los demás, «precio orientativo», con su enlace y la hora de consulta. Para verificar uno, abre su página con las fechas y las personas ' +
        '(o el navegador si la persona lo pide) y vuelve a comprobar.',
      matriz: rows.map(row => ({ nombre: row.name, enlace: row.url, consulta: row.source.checkedAt ?? 'sin consultar', via: row.source.via, resultado: row.verdict,
        ...(row.price ? { precio: { total: euros(row.price.totalCents), noche: euros(row.price.nightCents), persona: euros(row.price.personCents),
          personaNoche: euros(row.price.personNightCents), completo: row.price.complete, notas: row.price.notes,
          ...(row.evidence ? { estado: row.evidence.status, motivo: row.evidence.reason } : {}) } } : {}),
        condiciones: row.cells })),
      ...(section ? { ficha: written ? 'Matriz guardada en la ficha.' : 'La ficha no está en marcha o no tiene esa sección.' } : {}),
    })
  })

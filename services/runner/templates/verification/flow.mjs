// Nexo P21 · El verificador usa la app: ejecuta el recorrido `nexo-flow.json` del proyecto en un navegador real
// (crear un dato, recargar, comprobar). Los pasos se buscan por nombre accesible, como lo haría una persona.

const text = (value, max = 200) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

/** Valida el recorrido. Devuelve los pasos o la lista de problemas. */
export function parseFlow(value) {
  const problems = []
  const steps = value && typeof value === 'object' && Array.isArray(value.steps) ? value.steps : undefined
  if (!steps || steps.length < 3 || steps.length > 40) return { problems: ['nexo-flow.json: «steps» debe tener entre 3 y 40 pasos.'] }
  steps.forEach((step, i) => {
    const n = 'nexo-flow.json, paso ' + (i + 1)
    const keys = step && typeof step === 'object' ? Object.keys(step).sort().join(',') : ''
    const ok = keys === 'fill,value' ? text(step.fill) && typeof step.value === 'string' && step.value.length <= 500
      : keys === 'select,value' ? text(step.select) && text(step.value)
      : keys === 'check' ? text(step.check)
      : keys === 'click' ? text(step.click)
      : keys === 'reload' ? step.reload === true
      : keys === 'expect' ? text(step.expect)
      : keys === 'expectNot' ? text(step.expectNot) : false
    if (!ok) problems.push(n + ': paso no válido (' + (keys || 'vacío') + ').')
  })
  const lastReload = steps.findLastIndex(step => step?.reload === true)
  if (lastReload < 0) problems.push('nexo-flow.json: falta un paso { "reload": true } que compruebe que los datos se conservan.')
  else if (!steps.slice(lastReload + 1).some(step => text(step?.expect))) problems.push('nexo-flow.json: falta un «expect» después de recargar.')
  if (!steps.some(step => step && ('fill' in step || 'select' in step || 'check' in step || 'click' in step)))
    problems.push('nexo-flow.json: el recorrido no crea ni cambia nada.')
  return problems.length ? { problems } : { steps }
}

const describe = step => Object.entries(step).map(([k, v]) => k + (v === true ? '' : ' «' + v + '»')).join(' ')

/** Ejecuta los pasos en `page` (Playwright). Para en el primer fallo y lo devuelve como problema. */
export async function runFlow(page, steps, { timeout = 5_000 } = {}) {
  for (const [i, step] of steps.entries()) {
    try {
      if ('fill' in step) await page.getByLabel(step.fill, { exact: true }).first().fill(step.value, { timeout })
      else if ('select' in step) await page.getByLabel(step.select, { exact: true }).first().selectOption({ label: step.value }, { timeout })
        .catch(() => page.getByLabel(step.select, { exact: true }).first().selectOption(step.value, { timeout }))
      else if ('check' in step) await page.getByLabel(step.check, { exact: true }).first().check({ timeout })
      else if ('click' in step) await page.getByRole('button', { name: step.click, exact: true })
        .or(page.getByRole('link', { name: step.click, exact: true })).first().click({ timeout })
      else if ('reload' in step) await page.reload({ waitUntil: 'load', timeout: 15_000 })
      else if ('expect' in step) await page.getByText(step.expect).first().waitFor({ state: 'visible', timeout })
      else if ('expectNot' in step) {
        await page.waitForTimeout(300)
        if (await page.getByText(step.expectNot).count()) throw new Error('el texto sigue visible')
      }
    } catch (error) {
      const reason = String(error?.message ?? error).split('\n')[0].replace(/^[\w.]+: /, '').slice(0, 200)
      return ['Recorrido de uso, paso ' + (i + 1) + ' (' + describe(step) + '): ' + reason]
    }
  }
  return []
}

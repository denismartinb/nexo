import { test, expect } from './f1-fixture'

test('mantiene la entrada fluida con 300 mensajes largos y CPU limitada', async ({ page, api }, info) => {
  const mission = api.seed('Informe de calidad', 'running')
  for (let index = 0; index < 300; index++) {
    api.message(mission, index % 2 ? 'assistant' : 'user', ('Mensaje ' + index + '. Una propuesta con contexto y detalles. ').repeat(45).slice(0, 2000))
  }
  await page.goto('/chat?m=' + mission.id)
  const input = page.getByLabel('Pide lo que quieras', { exact: true })
  await expect(input).toBeVisible()
  await expect(page.getByRole('article', { name: mission.goal }).getByText(/^Mensaje \d+\./)).toHaveCount(300)
  await page.evaluate(() => document.fonts.ready)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.evaluate(() => {
    const samples = { frames: [] as number[], input: [] as number[], last: 0, active: true }
    Object.assign(window, { qualitySamples: samples })
    function frame(now: number) {
      if (!samples.active) return
      if (samples.last) samples.frames.push(now - samples.last)
      samples.last = now
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    document.addEventListener('input', () => {
      const start = performance.now()
      requestAnimationFrame(() => samples.input.push(performance.now() - start))
    }, { passive: true })
  })
  const text = 'Ajusta esta propuesta sin perder el contexto anterior.'
  await input.pressSequentially(text, { delay: 12 })
  await expect(input).toHaveValue(text)
  await input.fill('Una propuesta con todos sus detalles. '.repeat(60).slice(0, 2000))
  await expect(input).toHaveValue(/.{2000}/)
  await page.waitForTimeout(1000)
  const metrics = await page.evaluate(() => {
    const samples = (window as unknown as { qualitySamples: { frames: number[]; input: number[]; active: boolean } }).qualitySamples
    samples.active = false
    const percentile = (values: number[], p: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))]
    return { cpuSlowdown: 4, messages: 300, frameMedianMs: percentile(samples.frames, .5), frameP95Ms: percentile(samples.frames, .95), inputP95Ms: percentile(samples.input, .95), frames: samples.frames.length }
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await info.attach('rendimiento-' + info.project.name, { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' })
  console.log(info.project.name, metrics)
  expect(metrics.frames).toBeGreaterThan(20)
  expect(metrics.inputP95Ms).toBeLessThan(200)
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBe(info.project.name === 'mobile' ? 390 : 1440)
})

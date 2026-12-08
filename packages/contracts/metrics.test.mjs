import { test } from 'node:test'
import assert from 'node:assert/strict'
import { metricKey, canonical, rate, rateMeasurement, median, noiseBand, change } from './dist/metrics.js'

test('P19: nombres libres, unidades y valoración de Core Web Vitals', () => {
  assert.equal(metricKey('LCP móvil (laboratorio)'), 'lcp')
  assert.equal(metricKey('Largest Contentful Paint'), 'lcp')
  assert.equal(metricKey('INP móvil (usuarios reales)'), 'inp')
  assert.equal(metricKey('TTFB'), 'ttfb')
  assert.equal(metricKey('Rendimiento escritorio'), 'performance')
  assert.equal(metricKey('Entradas nuevas del blog'), undefined)
  assert.equal(canonical('lcp', 2.5, 's'), 2500)
  assert.deepEqual([rate('lcp', 2500), rate('lcp', 2501), rate('lcp', 4001)], ['bueno', 'mejorable', 'malo'])
  assert.deepEqual([rate('cls', 0.1), rate('cls', 0.26)], ['bueno', 'malo'])
  assert.deepEqual([rate('performance', 95), rate('performance', 70), rate('performance', 40)], ['bueno', 'mejorable', 'malo'])
  assert.equal(rateMeasurement('LCP', 4.2, 's'), 'malo')
  assert.equal(rateMeasurement('Entradas', 3), undefined)
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([1, 2, 3, 4]), 2.5)
  assert.equal(median([]), undefined)
})

test('P19: alerta solo fuera del ruido y si empeora de verdad', () => {
  // LCP 2400 → 2550 ms: +6 %, dentro del 10 % típico: ni siquiera es un cambio.
  assert.deepEqual(change('LCP', 2550, 2400), { outsideNoise: false, worse: true, rating: 'mejorable', previousRating: 'bueno', alert: false })
  // 2400 → 3000: fuera del ruido y baja de «bueno» a «mejorable» ⇒ alerta.
  assert.equal(change('LCP', 3000, 2400).alert, true)
  // Mejora grande: fuera del ruido pero no alerta.
  assert.equal(change('LCP', 1500, 2400).alert, false)
  // Empeora fuera del ruido pero sigue en «bueno»: no alerta.
  assert.equal(change('LCP', 1500, 1000).alert, false)
  // Ya malo y empeora fuera del ruido: alerta.
  assert.equal(change('LCP', 6000, 4500).alert, true)
  // Historia muy ruidosa: la banda crece con dos desviaciones y el salto deja de ser señal.
  const noisy = [2000, 3200, 2100, 3300, 2200]
  assert.ok(noiseBand('lcp', 2560, noisy) > 1000)
  assert.equal(change('LCP', 3200, 2560, noisy).outsideNoise, false)
  // Segundos: el mínimo absoluto se convierte (150 ms = 0,15 s).
  assert.equal(noiseBand('lcp', 1, [], 's'), 0.15)
  assert.equal(change('Entradas del blog', 9, 3), undefined, 'una cifra que no es de rendimiento no se valora')
})

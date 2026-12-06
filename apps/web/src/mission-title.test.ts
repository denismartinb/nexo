import assert from 'node:assert/strict'
import test from 'node:test'
import { missionTitle } from './mission-title.ts'

test('missionTitle strips fenced HTML and keeps the first sentence', () => {
  assert.equal(missionTitle('Crea una página web con este HTML: ```html <!doctype html><html></html>``` para una campaña.'),
    'Crea una página web con este HTML')
})

test('missionTitle removes markup and limits titles to 80 characters', () => {
  assert.equal(missionTitle('<b>Prepara</b> un informe. Segunda frase.'), 'Prepara un informe.')
  assert.equal(missionTitle('a'.repeat(90)).length, 80)
})

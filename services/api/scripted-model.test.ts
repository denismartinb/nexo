import assert from 'node:assert/strict'
import test from 'node:test'
import { ScriptedModel } from './scripted-model.ts'
import type { Node } from './mission.ts'

test('el proveedor scripted conduce las decisiones y bloqueos por el plan real', async () => {
  const model = new ScriptedModel()
  const decide = await model.plan('Decide si debemos publicar el resultado.') as Node[]
  const approve = await model.plan('Aprueba el envío del informe.') as Node[]
  assert.deepEqual(decide[1]?.risks, ['publication'])
  assert.deepEqual(approve[1]?.risks, ['irreversible'])
  await assert.rejects(() => model.plan('Investiga el bloqueo de acceso.'))
  const resumed = await model.plan('Investiga el bloqueo de acceso.') as Node[]
  assert.equal(resumed[0]?.tool, 'research')
})

test('el proveedor scripted entrega HTML cercado para comparar la vista web', async () => {
  class TestableScriptedModel extends ScriptedModel {
    respond(goal: string, node: Node) {
      return this.ask('Resuelve el paso de entrega.', { goal, node })
    }
  }
  const node: Node = { id: 'web', title: 'Crear la página', instruction: 'Preparar la web.', tool: 'draft', dependsOn: [], risks: [] }
  const result = await new TestableScriptedModel().respond('Crea una página web de ejemplo.', node)
  assert.match(String(result), /^```html\n<!doctype html>/i)
})

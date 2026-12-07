import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { englishFormula } from './es-functions.ts'
import { applySheetOps, columnName, parseA1, SheetEngine } from './index.ts'
import type { SheetTab } from '../../contracts/src/editing.ts'

const tab = (): SheetTab => ({ id: 'budget', name: 'Presupuesto', frozenRows: 1, cols: [{ width: 120 }], cells: { A1: { v: 10 }, A2: { v: 20 }, A3: { v: 30 }, B1: { v: 'uno' }, B2: { v: 'dos' }, C1: { v: true } } })
const examples: [string, unknown][] = [
  ['=SUMA(A1:A3)', 60], ['=PROMEDIO(A1:A3)', 20], ['=MAX(A1:A3)', 30], ['=MIN(A1:A3)', 10],
  ['=CONTAR(A1:A3)', 3], ['=CONTARA(A1:B2)', 4], ['=SI(A1>5;100;0)', 100], ['=SI(A1<5;100;0)', 0],
  ['=REDONDEAR(10/3;2)', 3.33], ['=ABS(-7)', 7], ['=ENTERO(10/3)', 3], ['=RAIZ(81)', 9],
  ['=POTENCIA(2;3)', 8], ['=RESIDUO(10;3)', 1], ['=PRODUCTO(A1:A3)', 6000], ['=MEDIANA(A1:A3)', 20],
  ['=Y(A1>5;A2>5)', true], ['=O(A1<5;A2>5)', true], ['=NO(A1>5)', false], ['=SI.ERROR(1/0;42)', 42],
  ['=SUMAR.SI(A1:A3;">15")', 50], ['=CONTAR.SI(A1:A3;">15")', 2],
  ['=CONCATENAR(B1;" ";B2)', 'uno dos'], ['=IZQUIERDA("Hola";2)', 'Ho'], ['=DERECHA("Hola";2)', 'la'],
  ['=LARGO("Nexo")', 4], ['=MAYUSC("nexo")', 'NEXO'], ['=MINUSC("NEXO")', 'nexo'], ['=EXTRAE("Nexo";2;2)', 'ex'], ['=BUSCARV(20;A1:B2;2;FALSO)', 'dos'],
]
for (const [formula, expected] of examples) test(formula, () => {
  const sheet = tab(); sheet.cells.D1 = { v: null, f: formula }
  assert.equal(new SheetEngine([sheet]).value(sheet.id, 'D1'), expected)
})
test('A1 parsing handles boundaries and rejects zero, malformed and out-of-range references', () => {
  assert.deepEqual(parseA1('AA10'), { col: 26, row: 9 }); assert.equal(columnName(16383), 'XFD')
  for (const bad of ['A0', 'A01', '0A', 'AAAA1', 'XFE1', 'A1048577']) assert.throws(() => parseA1(bad))
})
test('translates functions but never literals', () => assert.equal(englishFormula('=SI(A1;"SUMA(A1;A2)";"NO")'), 'IF(A1,"SUMA(A1;A2)","NO")'))
test('dependencies invalidate transitively when a cell is edited', () => {
  const sheet = tab(); sheet.cells.D1 = { v: null, f: '=SUMA(A1:A3)' }; sheet.cells.E1 = { v: null, f: '=D1*2' }
  const engine = new SheetEngine([sheet]); assert.equal(engine.value(sheet.id, 'E1'), 120)
  engine.set(sheet.id, 'A1', { v: 40 }); assert.equal(engine.value(sheet.id, 'E1'), 180)
})
test('change is atomic and keeps the original unchanged on invalid operations', () => {
  const content = { tabs: [tab()] }, before = structuredClone(content)
  assert.throws(() => applySheetOps(content, [{ op: 'set', tab: 'budget', a1: 'A1', cell: { v: 99 } }, { op: 'set', tab: 'missing', a1: 'A1', cell: { v: 12 } }]))
  assert.deepEqual(content, before)
})
test('insert column shifts values and formula references including absolute ones', () => {
  const sheet = tab(); sheet.cells.D1 = { v: null, f: '=SUMA($A$1:C3)' }
  const next = applySheetOps({ tabs: [sheet] }, [{ op: 'insert_col', tab: 'budget', at: 'A', header: 'IVA' }])
  assert.equal(next.tabs[0].cells.E1.f, '=SUMA($B$1:D3)'); assert.equal(next.tabs[0].cells.B1.v, 10)
})
test('cross-sheet references, error handling and circular references remain safe with parser reuse', () => {
  const first = tab(), second = { ...tab(), id: 'other', name: 'Pagos' }
  first.cells.D1 = { v: null, f: '=Pagos!A1*2' }; first.cells.E1 = { v: null, f: '=1/0' }; first.cells.F1 = { v: null, f: '=SI.ERROR(E1;42)' }; first.cells.G1 = { v: null, f: '=G1+1' }
  const engine = new SheetEngine([first, second])
  assert.equal(engine.value('budget', 'D1'), 20); assert.equal(engine.value('budget', 'F1'), 42)
  assert.equal(engine.value('budget', 'G1'), '#CIRC!')
  engine.set('other', 'A1', { v: 30 }); assert.equal(engine.value('budget', 'D1'), 60)
})
test('sorting keeps full rows together and the frozen header unchanged', () => {
  const content = { tabs: [tab()] }
  content.tabs[0].cells.B3 = { v: 'tres' }
  const sorted = applySheetOps(content, [{ op: 'sort', tab: 'budget', column: 'A', direction: 'desc' }])
  assert.equal(sorted.tabs[0].cells.A1.v, 10); assert.equal(sorted.tabs[0].cells.A2.v, 30); assert.equal(sorted.tabs[0].cells.B2.v, 'tres')
})
test('column insertion updates cross-tab references, not other-sheet ranges or function names', () => {
  const first = tab(), second = { ...tab(), id: 'other', name: 'Pagos' }
  first.cells.D1 = { v: null, f: '=SUMA(Pagos!A1:B3)+LOG10(100)+A1' }
  second.cells.D1 = { v: null, f: '=Presupuesto!A1+A1' }
  const next = applySheetOps({ tabs: [first, second] }, [{ op: 'insert_col', tab: 'budget', at: 'A', header: 'IVA' }])
  assert.equal(next.tabs[0].cells.E1.f, '=SUMA(Pagos!A1:B3)+LOG10(100)+B1')
  assert.equal(next.tabs[1].cells.D1.f, '=Presupuesto!B1+A1')
})

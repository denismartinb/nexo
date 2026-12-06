import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { ArrowUpRight, BarChart3, Code2, Palette } from 'lucide-react'
import { BarChart, RichResponse } from '../src/rich-response'

const examples = [
  { id: 'answer', title: 'Pregunta y análisis', prompt: '¿Cómo cambia la preparación poscuántica?', icon: BarChart3 },
  { id: 'design', title: 'Diseño y artefactos', prompt: 'Diseña una portada para un refugio de montaña', icon: Palette },
  { id: 'project', title: 'Desarrollo web', prompt: 'Crea una web de seguimiento de incidencias', icon: Code2 },
] as const
type Example = typeof examples[number]['id']
const answer = '## Preparación poscuántica\nEmpieza por identificar qué sistemas dependen de criptografía de clave pública. Los datos de larga vida merecen atención primero.\n\n| Área | Próximo paso |\n| --- | --- |\n| Inventario | Localizar firmas, certificados y bibliotecas |\n| Compatibilidad | Medir dependencias y tamaño de mensajes |\n| Piloto | Validar interoperabilidad en un entorno aislado |'
const state = [['Diseñar', 'Experiencia y estados'], ['Implementar', 'Componentes y estilos'], ['Verificar', 'Pruebas y accesibilidad']]
const files = [{ name: 'index.html', code: '<main>\n  <h1>Seguimiento de incidencias</h1>\n  <ul id="incidencias"></ul>\n</main>' },
  { name: 'incidencias.ts', code: "export const incidencias = [\n  { title: 'Revisar catálogo', status: 'En curso' },\n  { title: 'Comprobar alertas', status: 'Resuelta' },\n]" },
  { name: 'incidencias.test.ts', code: "assert.equal(incidencias.length, 2)\nassert.ok(incidencias.every(item => item.status))" }]
const illustration = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 90"><rect width="300" height="90" rx="12" fill="#e5eff6"/><path d="M66 45H234M124 28l52 34m-52 0 52-34" stroke="#4d719b" stroke-width="3"/><g fill="#375b86"><circle cx="66" cy="45" r="12"/><circle cx="150" cy="45" r="15"/><circle cx="234" cy="45" r="12"/></g></svg>')

function Preview({ title, children }: { title: string; children: string }) {
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
  return <iframe className="demo-preview" title={title} sandbox="" srcDoc={'<!doctype html><html lang="es"><meta charset="utf-8">' + policy + children + '</html>'} />
}

function cover(version: number) {
  const [background, mountain] = [['#183e3b', '#8eb8a3'], ['#4d342d', '#e4a565'], ['#2c3b55', '#a6b7e0']][(version - 1) % 3]
  return `<body style="margin:0;background:${background};color:#fff9e9;font:16px system-ui;min-height:100vh;display:grid;align-content:center;padding:24px;box-sizing:border-box">
  <small style="letter-spacing:.24em">SENDEROS · EST. 1982</small><h1 style="font:48px Georgia;margin:14px 0">Refugio del Norte</h1>
  <svg viewBox="0 0 380 105" width="100%" height="77" role="img" aria-label="Silueta de montañas"><path d="M0 100L90 37l43 25L230 4l150 96Z" fill="${mountain}"/><path d="M181 31l49-27 39 25-42-10-18 15Z" fill="#fff9e9"/></svg>
  <p style="margin:8px 0">Una pausa entre montañas.</p></body>`
}

function Design() {
  const [versions, setVersions] = useState(2)
  const [selected, setSelected] = useState(2)
  const [active, setActive] = useState(2)
  const [compare, setCompare] = useState(false)
  const [note, setNote] = useState('')
  const [feedback, setFeedback] = useState('')
  const [generating, setGenerating] = useState(false)
  return <div className="demo-columns">
    <div className="stack"><h3>Conversación</h3><p>He preparado una portada con una ilustración de montaña y tipografía editorial.</p>
      {feedback && <p role="status">Tú: {feedback}</p>}
      <form className="form-stack" onSubmit={event => {
        event.preventDefault()
        if (!note.trim() || generating) return
        setFeedback(note); setNote(''); setGenerating(true)
        setTimeout(() => { setVersions(versions + 1); setSelected(versions + 1); setActive(versions + 1); setGenerating(false) }, 500)
      }}><label>Pide un cambio simulado<textarea value={note} onChange={event => setNote(event.target.value)} required /></label>
      <button className="button primary" disabled={generating}>Iterar diseño</button></form>
    </div>
    <div className="stack"><div className="card-top"><h3>Lienzo</h3><span className="badge">v{active} activa</span></div>
      <label>Versión <select value={selected} onChange={event => setSelected(Number(event.target.value))}>
        {Array.from({ length: versions }, (_, i) => <option key={i} value={i + 1}>v{i + 1}</option>)}</select></label>
      {generating && <small role="status">Generando versión simulada…</small>}
      <Preview title={'Refugio del Norte · v' + selected}>{cover(selected)}</Preview>
      {compare && selected !== 1 && <Preview title="Refugio del Norte · v1 de referencia">{cover(1)}</Preview>}
      <div className="prompt-row">
        <button className="button secondary compact" disabled={selected === 1} aria-pressed={compare && selected !== 1} onClick={() => setCompare(!compare)}>Comparar con v1</button>
        <button className="button secondary compact" disabled={selected === active} onClick={() => setActive(selected)}>Restaurar v{selected}</button>
        <a className="button secondary compact" download={'refugio-v' + selected + '.html'} href={'data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset="utf-8">' + cover(selected))}>Exportar HTML</a>
      </div>
    </div>
  </div>
}

function Project() {
  const [file, select] = useState(0)
  return <div className="stack">
    <ol className="demo-plan" aria-label="Plan de agentes">{state.map(([title, description]) =>
      <li key={title}><strong>{title}</strong><small>{description}</small></li>)}</ol>
    <div className="demo-columns">
      <div className="stack"><h3>Archivos</h3><nav className="prompt-row" aria-label="Archivos del proyecto">{files.map((entry, index) =>
        <button className="button secondary compact" aria-pressed={index === file} onClick={() => select(index)} key={entry.name}>{entry.name}</button>)}</nav>
        <pre className="demo-code"><code>{files[file].code}</code></pre>
        <details open><summary>Registro de pruebas simulado</summary><pre className="demo-code">✓ 2 casos superados{ '\n' }✓ Vista privada preparada</pre></details>
      </div>
      <div className="stack"><h3>Vista privada</h3>
        <Preview title="Vista privada del proyecto de ejemplo">{'<body style="background:#edf3f5;font:16px system-ui;color:#24384b;padding:25px"><small>EQUIPO · OPERACIONES</small><h1>Incidencias</h1><p style="background:white;padding:12px">Revisar catálogo · En curso</p><p style="background:white;padding:12px">Comprobar alertas · Resuelta</p></body>'}</Preview>
        <small>Publicación desactivada. Una publicación real requeriría aprobación.</small>
      </div>
    </div>
  </div>
}

export function OutputDemo() {
  const [example, setExample] = useState<Example>()
  const reduce = useReducedMotion()
  return <section className="surface stack demo-outputs" aria-label="Laboratorio de resultados">
    <div className="card-top"><h2>Laboratorio de resultados</h2><span className="badge">Demo · Simulado</span></div>
    <div className="prompt-row">{examples.map(item => <button className="button secondary compact" key={item.id} aria-pressed={example === item.id} onClick={() => setExample(item.id)}>
      <item.icon size={16} />{item.title}<ArrowUpRight size={13} /></button>)}</div>
    {example && <motion.div className="stack" key={example} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      <p className="callout">{examples.find(item => item.id === example)?.prompt}</p>
      {example === 'answer' && <div className="demo-columns"><RichResponse text={answer} /><div className="stack">
        <BarChart title="Prioridad ilustrativa (1 a 5)" points={[{ label: 'Inventario', value: 5 }, { label: 'Compatibilidad', value: 4 }, { label: 'Piloto', value: 3 }]} />
        <img className="demo-illustration" src={illustration} alt="Ilustración: sistemas conectados que comparten dependencias criptográficas" />
        <a href="https://csrc.nist.gov/projects/post-quantum-cryptography" target="_blank" rel="noreferrer">Fuente: NIST · Criptografía poscuántica</a>
      </div></div>}
      {example === 'design' && <Design />}
      {example === 'project' && <Project />}
    </motion.div>}
  </section>
}

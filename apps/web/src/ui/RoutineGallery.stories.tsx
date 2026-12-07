import { Repeat2 } from 'lucide-react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { RoutineDisplayResult } from '@nexo/contracts'
import { RoutineResult } from '../routines/cards/RoutineResult'
import s from './HomeDashboard.module.css'

const samples: (RoutineDisplayResult & { title: string; schedule: string })[] = [
  { display: 'sparkline', title: 'Precio del bitcoin', schedule: 'Cada 10 min · si cambia > 2 %',
    data: { value: '87.412 €', delta: '+1,8 % en 24 h', series: [85500, 86000, 85930, 86200, 86120, 86850, 86750, 87412] } },
  { display: 'bars', title: 'Vuelo Madrid → Lisboa', schedule: 'Cada 3 h · si baja de 90 €',
    data: { value: '89 €', delta: 'Bajó 12 €', bars: [96, 92, 89, 104, 118, 131, 99].map((value, i) => ({ label: ['L', 'M', 'X', 'J', 'V', 'S', 'D'][i], value })) } },
  { display: 'threshold', title: 'Acciones de Apple', schedule: 'Cada hora en bolsa',
    data: { value: '178,40 €', delta: '−3,2 % hoy', current: 178.4, threshold: 180, rule: 'Por debajo de tu umbral de 180 €' } },
  { display: 'bullets', title: 'Tu mañana', schedule: 'Cada día · 7:30',
    data: { headline: '3 reuniones, 2 correos que importan y 14° con sol.', items: ['9:30 · Revisión con Marta', '12:00 · Dentista', '17:00 · Llamar al gestor'] } },
  { display: 'route', title: 'Al trabajo', schedule: 'Laborables · 8:00',
    data: { from: 'Casa', to: 'Trabajo', minutes: 24, detail: '+6 min por obras en M-30' } },
  { display: 'tracking', title: 'Zapatillas · Zalando', schedule: 'Cada hora · en cada cambio',
    data: { steps: ['Pedido', 'Enviado', 'En reparto', 'Entregado'], current: 2 } },
  { display: 'score', title: 'Real Madrid', schedule: 'Tras cada partido', data: { home: 'Madrid', away: 'Sevilla', homeScore: 2, awayScore: 1 } },
  { display: 'diff', title: 'Ayudas al alquiler · Comunidad', schedule: 'Cada día · solo si cambia algo',
    data: { before: '15 de diciembre', after: '31 de enero · Se puede presentar por internet' } },
  { display: 'mail', title: 'Correo que importa', schedule: 'Cada día · 9:00',
    data: { sender: 'Hacienda', subject: 'Requerimiento de documentación', snippet: 'Responder al requerimiento' } },
  { display: 'ring', title: 'Agua', schedule: 'Cada 2 h de 9 a 21', data: { label: 'Vas bien', percent: 62.5, value: '5 de 8' } },
  { display: 'stack', title: 'Gastos de noviembre', schedule: 'Cada lunes · 9:00',
    data: { value: '1.400 €', segments: [{ label: 'Casa', value: 620 }, { label: 'Comida', value: 410 }, { label: 'Transporte', value: 140 }, { label: 'Ocio', value: 230 }] } },
  { display: 'availability', title: 'Rosalía · Madrid', schedule: 'Cada 30 min · aviso al abrir la venta',
    data: { label: 'Salen a la venta en 1 h 52 min', available: false, detail: 'Te aviso 10 minutos antes' } },
  { display: 'list', title: 'Para leer esta semana', schedule: 'Cada lunes · 7:00',
    data: { headline: '3 lecturas', items: ['Agentes que aprenden de sus errores', 'Cómo medir la confianza en la IA', 'Interfaces que explican lo justo'] } },
  { display: 'status', title: 'Web de Denis Studio', schedule: 'Cada 10 min · aviso si cae',
    data: { state: 'ok', label: '99,98 %', detail: '30 días · 1 caída de 4 min el día 23' } },
  { display: 'progress', title: 'Menú de la semana', schedule: 'Cada domingo · 18:00',
    data: { title: 'Lista de la compra', percent: 33, detail: 'Faltan salmón y leche de coco.' } },
]

const meta = { title: 'Brisa/Rutinas/Galería' } satisfies Meta
export default meta

export const Variantes: StoryObj = {
  render: () => <main style={{ margin: '0 auto', maxWidth: 1240, padding: 24 }}>
    <h1>Galería · Tarjetas de rutina para Inicio</h1>
    <p>Quince formas de presentar una novedad. Datos de muestra.</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,240px),1fr))', gap: 16, marginTop: 24, alignItems: 'start' }}>
      {samples.map(result => <article key={result.display} className={s.card} aria-label={result.title}>
        <header className={s.meta}><span><Repeat2 size={14} />{result.title}</span></header>
        <RoutineResult display={result.display} result={result} />
        <footer><small>{result.schedule}</small></footer>
      </article>)}
    </div>
  </main>,
}

import type { Output } from '../../../../packages/contracts/src/outputs'

const image = 'https://images.unsplash.com/photo-1490730141103-6cac27aaab94?w=800&q=80'
export const outputs: Output[] = [
  { component: 'comparison', props: { title: 'Tres opciones, una buena decisión', columns: ['Proveedor', 'Precio', 'Plazo'], rows: [{ cells: ['Estudio Norte', 14400, '3 semanas'], recommended: true, reason: 'Mejor equilibrio de precio y plazo' }, { cells: ['Casa Clara', 16800, '4 semanas'] }, { cells: ['Forma', 15200, '6 semanas'] }] } },
  { component: 'products', props: { title: 'Lámparas para tu rincón', items: [{ id: 'l1', name: 'Luz de sobremesa', price: 89, currency: 'EUR', detail: 'Lino natural · luz cálida regulable' }, { id: 'l2', name: 'Lámpara de lectura', price: 119, currency: 'EUR', detail: 'Brazo articulado · acabado mate' }] } },
  { component: 'line_chart', props: { title: 'Tu ahorro, con perspectiva', unit: '€', points: [{ label: 'Sep', value: 480 }, { label: 'Oct', value: 760 }, { label: 'Nov', value: 920 }, { label: 'Dic', value: 1240 }] } },
  { component: 'donut_chart', props: { title: 'Dónde se va el presupuesto', unit: '€', points: [{ label: 'Muebles', value: 6400 }, { label: 'Mano de obra', value: 4800 }, { label: 'Electrodomésticos', value: 3200 }] } },
  { component: 'timeline', props: { title: 'Un fin de semana en Oporto', days: [{ id: 'd1', title: 'Viernes · Llegar sin prisa', items: ['18:00 · Paseo por la Ribeira', '20:30 · Cena junto al río'] }, { id: 'd2', title: 'Sábado · Descubrir la ciudad', items: ['10:00 · Livraria Lello', '16:00 · Jardines del Palacio de Cristal'] }] } },
  { component: 'map', props: { title: 'Tus paradas en el mapa', points: [{ id: 'm1', label: 'Ribeira', lat: 41.1405, lng: -8.613 }, { id: 'm2', label: 'Livraria Lello', lat: 41.1469, lng: -8.6149 }] } },
  { component: 'images', props: { title: 'Cuatro formas de imaginarlo', images: ['A', 'B', 'C', 'D'].map(id => ({ id, url: image, alt: 'Luz natural al amanecer · propuesta ' + id })) } },
  { component: 'canvas', props: { title: 'Cartel del mercadillo', artifactId: 'demo-canvas', detail: 'A4, post y story · todo editable' } },
  { component: 'presentation', props: { title: 'La idea, en tres diapositivas', slides: [{ title: 'Un espacio para compartir', text: 'Una cocina abierta, luminosa y práctica.' }, { title: 'Materiales que duran', text: 'Madera natural, piedra y detalles discretos.' }, { title: 'El siguiente paso', text: 'Comparar los presupuestos y cerrar una visita.' }] } },
  { component: 'web', props: { title: 'Tu web del mercadillo', artifactId: 'demo-web', previewUrl: '/v1/artifacts/demo-web/preview' } },
  { component: 'live', props: { title: 'La energía, ahora', value: 0.124, unit: '€/kWh', updatedAt: 1796648400000 } },
  { component: 'email', props: { title: 'El correo, listo para tu OK', to: 'estudio@example.com', subject: 'Visita para medir la cocina', body: 'Hola, nos encaja vuestra propuesta. ¿Podemos concertar una visita la próxima semana? Gracias.' } },
  { component: 'steps', props: { title: 'Ya está en marcha', items: [{ id: 's1', text: 'Comparar los tres presupuestos', owner: 'nexo', done: true }, { id: 's2', text: 'Confirmar la visita', owner: 'user', done: false }] } },
  { component: 'sources', props: { title: 'Una respuesta con fundamento', body: 'La propuesta prioriza ventilación, luz natural y materiales duraderos.', sources: [{ title: 'Guía de rehabilitación energética', url: 'https://www.idae.es', excerpt: 'Medidas de eficiencia para edificios y hogares.' }] } },
  { component: 'event', props: { title: 'Visita del estudio', start: '2026-12-10T11:00:00+01:00', end: '2026-12-10T12:00:00+01:00', location: 'En casa', description: 'Medición y revisión de materiales.' } },
  { component: 'quiz', props: { title: 'Un minuto para aprender', question: '¿Qué reduce más el consumo de agua?', answers: ['Un aireador en el grifo', 'Un grifo más grande', 'Mayor presión'], correct: 0, explanation: 'Un aireador mezcla aire y agua para mantener la sensación de caudal.' } },
  { component: 'before_after', props: { title: 'Antes y después', before: image, after: image + '&sat=-100', alt: 'Propuesta de luz y color' } },
  { component: 'audio', props: { title: 'Tu resumen para llevar', src: '/v1/artifacts/demo-audio/audio', duration: 42, transcript: 'He comparado las tres opciones. Estudio Norte ofrece la mejor relación entre precio, materiales y plazo.' } },
  { component: 'mini_app', props: { title: 'Haz tus números', kind: 'mortgage', amount: 200000, rate: 3, years: 25 } },
  { component: 'achievement', props: { title: 'Un pequeño gran paso', value: '1.240 €', detail: 'Ahorrados este trimestre. Tu plan está funcionando.' } },
]

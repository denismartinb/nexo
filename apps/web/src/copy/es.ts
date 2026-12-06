export const copy = {
  brand: 'Nexo', home: 'Inicio', chat: 'Chats', newTask: 'Nueva tarea', send: 'Pedir',
  ask: 'Pide lo que quieras', reply: 'Pide otra cosa o responde a Nexo…',
  emptyChat: 'Pide algo y lo resolvemos aquí, en esta conversación.',
  emptyDay: 'Nada en marcha. Pide algo arriba.', day: 'Tu día',
  working: 'En curso', approval: 'Necesita tu OK', all: 'Todo', topics: 'Temas', routines: 'Rutinas',
  openChat: 'Abrir en el chat', thinking: 'Entendiendo lo que necesitas', agents: 'Subagentes en paralelo',
  approve: 'Aprobar', reject: 'Todavía no', close: 'Cerrar', respond: 'Responder', cancel: 'Cancelar tarea',
  document: 'Documento', openCanvas: 'Abrir lienzo', download: 'Descargar', settings: 'Ajustes',
  connectionError: 'No he podido conectar. Tu encargo sigue aquí; vuelve a intentarlo.',
  offline: 'Estás sin conexión. Guarda esta pestaña y seguimos cuando vuelvas.',
  filters: ['Todo', 'En curso', 'Temas', 'Rutinas'],
  presets: [
    { id: 'web', label: 'Web', text: 'Crea la web de mi estudio y publícala' },
    { id: 'browser', label: 'Tarea en una web', text: 'Entra en la web del taller y pídeme cita para el jueves' },
    { id: 'design', label: 'Diseño', text: 'Diseña un cartel para la inauguración' },
    { id: 'info', label: 'Información', text: '¿Cómo van las ventas online este mes?' },
  ],
} as const

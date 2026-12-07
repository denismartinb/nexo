export function FirstUse({ start, settings, dismiss }: { start: () => void; settings: () => void; dismiss: () => void }) {
  return <section className="surface stack" aria-label="Primeros pasos con Nexo">
    <h2>Empieza con Nexo</h2>
    <ol>
      <li>Cuéntame qué quieres conseguir. <button className="button secondary" onClick={start}>Escribir un encargo</button></li>
      <li>Vuelve a este chat para revisar la entrega o pedirme cambios.</li>
      <li>Si lo necesitas, revisa las conexiones disponibles. <button className="button secondary" onClick={settings}>Abrir conexiones</button></li>
    </ol>
    <button className="button secondary" onClick={dismiss}>Omitir primeros pasos</button>
  </section>
}

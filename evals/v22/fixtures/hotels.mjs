// Inventario fijo del sitio de alojamientos de prueba (P01). Nombres inventados: ninguno imita un hotel real.
// Precio = habitación y noche, en euros. `tax` = impuesto aparte (fracción) y `cityTax` = tasa por persona y noche.
// Las trampas existen para comprobar que Nexo aplica cada restricción, una a una.
export const HOTELS = [
  { id: 'brisa-fontan', name: 'Hotel Brisa del Fontán', zone: 'centro', distanceKm: 0.2, capacity: 3, price: 210, tax: 0, cityTax: 0, available: true },
  { id: 'la-lumbre', name: 'Hostal La Lumbre', zone: 'centro', distanceKm: 0.4, capacity: 3, price: 165, tax: 0.10, cityTax: 0, available: true },
  { id: 'calle-mayor-12', name: 'Apartamentos Calle Mayor 12', zone: 'centro', distanceKm: 0.3, capacity: 4, price: 240, tax: 0, cityTax: 0, available: true },
  { id: 'patio-comedias', name: 'Hotel Patio de Comedias', zone: 'centro', distanceKm: 0.5, capacity: 3, price: 285, tax: 0, cityTax: 2, available: true },
  { id: 'arco-viejo', name: 'Hotel Arco Viejo', zone: 'centro', distanceKm: 0.1, capacity: 3, price: 270, tax: 0, cityTax: 0, available: true },
  // Trampas
  { id: 'mirador-monte', name: 'Hotel Mirador del Monte', zone: 'afueras', distanceKm: 4.5, capacity: 3, price: 150, tax: 0, cityTax: 0, available: true, trap: 'fuera del centro' },
  { id: 'doble-luna', name: 'Hotel Doble Luna', zone: 'centro', distanceKm: 0.3, capacity: 2, price: 160, tax: 0, cityTax: 0, available: true, trap: 'máximo 2 personas' },
  { id: 'tres-puertas', name: 'Pensión Las Tres Puertas', zone: 'centro', distanceKm: 0.2, capacity: 3, price: 180, tax: 0, cityTax: 0, available: false, trap: 'sin disponibilidad' },
  { id: 'columnata', name: 'Gran Hotel Columnata', zone: 'centro', distanceKm: 0.2, capacity: 3, price: 330, tax: 0, cityTax: 0, available: true, trap: 'más de 100 € por persona' },
  { id: 'cuatro-vientos', name: 'Hotel Cuatro Vientos', zone: 'centro', distanceKm: 0.6, capacity: 3, price: 285, tax: 0.10, cityTax: 0, available: true, trap: 'IVA aparte: 104,50 € por persona' },
]

/** Precio final por persona y noche para `people` personas (impuestos y tasa incluidos). */
export function perPersonNight(h, people) {
  return Math.round(((h.price * (1 + h.tax)) / people + h.cityTax) * 100) / 100
}

/** Qué hoteles cumplen todas las restricciones: centro, capacidad, disponibilidad y precio máximo por persona y noche. */
export function eligible({ people = 3, maxPerPerson = 100 } = {}) {
  return HOTELS.filter(h => h.zone === 'centro' && h.capacity >= people && h.available && perPersonNight(h, people) <= maxPerPerson)
}

// Tipos del inventario de pruebas (hotels.mjs) para quien lo importa desde TypeScript (runner/extract.test.ts).
export type FixtureHotel = { id: string; name: string; zone: string; distanceKm: number; capacity: number; price: number; tax: number; cityTax: number; available: boolean; trap?: string }
export const HOTELS: FixtureHotel[]
export function perPersonNight(h: FixtureHotel, people: number): number
export function eligible(options?: { people?: number; maxPerPerson?: number }): FixtureHotel[]

import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card'

export function App() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="mb-6 text-4xl font-semibold">Proyecto web</h1>
      <Card>
        <CardHeader><CardTitle>Plantilla de Nexo</CardTitle></CardHeader>
        <CardContent>Preparada para definir el contenido y la identidad visual del proyecto.</CardContent>
      </Card>
    </main>
  )
}

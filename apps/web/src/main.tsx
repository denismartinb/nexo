import { QueryClient,QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'
import { sharedDeliverablePath } from './deliverable-contract'
import { Connected } from './connected'
import './brisa/global.css'
import { startTheme } from './brisa/theme'

startTheme()
const SharedDeliverable = lazy(() => import('./brisa/SharedDeliverable').then(module => ({ default: module.SharedDeliverable })))
const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } })
function MissionAlias() {
  const { id } = useParams()
  return <Navigate replace to={'/chat?m=' + encodeURIComponent(id ?? '')} />
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><QueryClientProvider client={client}>
  <Routes>
    <Route path="/m/:id" element={<MissionAlias />} />
    <Route path="/m/:id/subagentes/*" element={<MissionAlias />} />
    <Route path="/chats" element={<Navigate replace to="/misiones" />} />
    <Route path={sharedDeliverablePath} element={<Suspense fallback={<p role="status">Abriendo el entregable…</p>}><SharedDeliverable /></Suspense>} />
    <Route path="*" element={<Connected />} />
  </Routes>
</QueryClientProvider></BrowserRouter>)

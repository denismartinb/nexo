import { QueryClient,QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Connected } from './connected'
import './brisa/global.css'
import { startTheme } from './brisa/theme'

startTheme()
const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } })
createRoot(document.getElementById('root')!).render(<BrowserRouter><QueryClientProvider client={client}>
  <Connected />
</QueryClientProvider></BrowserRouter>)

import { QueryClient,QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Connected } from './connected'
import './style.css'

const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } } })
createRoot(document.getElementById('root')!).render(<BrowserRouter><QueryClientProvider client={client}>
  <MotionConfig reducedMotion="user"><Connected /></MotionConfig>
</QueryClientProvider></BrowserRouter>)

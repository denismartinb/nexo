import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import { Connected } from './live'
import './style.css'

createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><Connected /></MotionConfig>)

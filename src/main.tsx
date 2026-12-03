import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted fonts (the CSP allows no third-party font hosts).
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/space-grotesk' // display face: wordmark + headings
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

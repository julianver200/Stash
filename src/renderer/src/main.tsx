import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/app.css'

// AC-27: main stamps the first frame's theme on <html>; later changes arrive as events.
window.stashApi.onThemeChanged(({ theme }) => {
  document.documentElement.classList.toggle('dark', theme === 'dark')
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

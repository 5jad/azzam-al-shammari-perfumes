import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { applyTheme, initialContent } from './lib/store'

// الأدمن ملف منفصل، فالزبون ما يحمله
const Admin = lazy(() => import('./admin/Admin'))
const isAdmin = /^\/admin\/?$/.test(location.pathname)

applyTheme(initialContent.color)

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isAdmin ? <Suspense><Admin /></Suspense> : <App />}</StrictMode>,
)

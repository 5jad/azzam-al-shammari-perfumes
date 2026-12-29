import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

// الأدمن ملف منفصل، فالزبون ما يحمله
const Admin = lazy(() => import('./admin/Admin'))
const isAdmin = /^\/admin\/?$/.test(location.pathname)

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isAdmin ? <Suspense><Admin /></Suspense> : <App />}</StrictMode>,
)

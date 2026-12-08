import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fontes/fontes.css'
import './lib/tema'
import App from './App'
import './estilo.css'

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)

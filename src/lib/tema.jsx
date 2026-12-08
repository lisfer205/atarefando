import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

// Tema: claro, escuro ou automático (segue o celular/computador)
const CHAVE = 'atarefando-tema'
const sistemaEscuro = () => matchMedia('(prefers-color-scheme: dark)').matches
const temaSalvo = () => localStorage.getItem(CHAVE) || 'auto'
const efetivo = escolha => (escolha === 'auto' ? (sistemaEscuro() ? 'escuro' : 'claro') : escolha)

function aplicar(escolha) {
  const tema = efetivo(escolha)
  document.documentElement.dataset.tema = tema
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', tema === 'escuro' ? '#0b1d3a' : '#1b3a6b')
}

// aplica já no carregamento, antes do React, para não piscar
aplicar(temaSalvo())
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => temaSalvo() === 'auto' && aplicar('auto'))

export function useTema() {
  const [tema, setTema] = useState(temaSalvo)
  useEffect(() => { localStorage.setItem(CHAVE, tema); aplicar(tema) }, [tema])
  return [tema, setTema]
}

export const OPCOES_TEMA = { claro: 'Claro', escuro: 'Escuro', auto: 'Automático' }

// Escolha do tema em segmentos (janela de configurações)
export function EscolhaTema() {
  const [tema, setTema] = useTema()
  return (
    <div className="segmentos" role="radiogroup" aria-label="Tema">
      {Object.entries(OPCOES_TEMA).map(([k, v]) => (
        <button type="button" key={k} role="radio" aria-checked={tema === k} className={tema === k ? 'ligado' : ''}
          onClick={() => setTema(k)}>{v}</button>
      ))}
    </div>
  )
}

// Botão rápido claro/escuro (tela de login)
export function BotaoTema() {
  const [tema, setTema] = useTema()
  const escuro = efetivo(tema) === 'escuro'
  return (
    <button type="button" className="icone" onClick={() => setTema(escuro ? 'claro' : 'escuro')}
      title={escuro ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'} aria-label="Alternar tema">
      {escuro ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  )
}

import { useEffect, useState } from 'react'

const CHAVE = 'atarefando-tema'
const inicial = () =>
  localStorage.getItem(CHAVE) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro')

// aplica já no carregamento, antes do React, para não piscar
document.documentElement.dataset.tema = inicial()

export function BotaoTema() {
  const [tema, setTema] = useState(inicial)
  useEffect(() => {
    document.documentElement.dataset.tema = tema
    localStorage.setItem(CHAVE, tema)
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', tema === 'escuro' ? '#0b1d3a' : '#1b3a6b')
  }, [tema])
  const escuro = tema === 'escuro'
  return (
    <button className="tema" onClick={() => setTema(escuro ? 'claro' : 'escuro')}
      title={escuro ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'} aria-label="Alternar tema">
      {escuro ? '☀️' : '🌙'}
    </button>
  )
}

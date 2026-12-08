import { useEffect, useRef, useState } from 'react'
import { Upload, X } from 'lucide-react'

// Chave liga/desliga (no lugar de "Ativo" / "Inativo" em texto)
export function Chave({ ligado, aoMudar, rotulo, rotuloDesligado, desabilitado, titulo }) {
  return (
    <button type="button" role="switch" aria-checked={ligado} className={`chave ${ligado ? 'ligada' : ''}`}
      onClick={() => !desabilitado && aoMudar(!ligado)} disabled={desabilitado} title={titulo}>
      <span className="trilho"><span className="bolinha" /></span>
      {rotulo && <span className="chave-rotulo">{ligado ? rotulo : (rotuloDesligado ?? rotulo)}</span>}
    </button>
  )
}

// Botão só com ícone; o texto aparece como dica (e é lido pelo leitor de tela)
export function BotaoIcone({ icone: Icone, titulo, aoClicar, perigo, tamanho = 18, className = '', ...resto }) {
  return (
    <button type="button" className={`icone ${perigo ? 'perigo' : ''} ${className}`} onClick={aoClicar}
      title={titulo} aria-label={titulo} {...resto}>
      <Icone size={tamanho} strokeWidth={2} />
    </button>
  )
}

// Área de upload: toca para escolher ou arrasta o arquivo
export function EnviarArquivo({ aceitar = '.csv', texto = 'Arraste o arquivo aqui ou toque para escolher', dica, aoEscolher }) {
  const entrada = useRef(null)
  const [sobre, setSobre] = useState(false)
  function escolher(arquivos) {
    const arq = arquivos?.[0]
    if (arq) aoEscolher(arq)
  }
  return (
    <div className={`upload ${sobre ? 'sobre' : ''}`} role="button" tabIndex={0}
      onClick={() => entrada.current?.click()}
      onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && entrada.current?.click()}
      onDragOver={e => { e.preventDefault(); setSobre(true) }}
      onDragLeave={() => setSobre(false)}
      onDrop={e => { e.preventDefault(); setSobre(false); escolher(e.dataTransfer.files) }}>
      <Upload size={26} />
      <span>{texto}</span>
      <small>{dica ?? `Arquivo ${aceitar.split(',')[0]}`}</small>
      <input ref={entrada} type="file" accept={aceitar} hidden
        onChange={e => { escolher(e.target.files); e.target.value = '' }} />
    </div>
  )
}

// Arquivo escolhido, com o ✕ para trocar
export function ArquivoEscolhido({ nome, aoTirar }) {
  return (
    <div className="arquivo-escolhido">
      <span>{nome}</span>
      <BotaoIcone icone={X} titulo="Trocar arquivo" aoClicar={aoTirar} />
    </div>
  )
}

// Janela por cima da tela (fecha no ✕, no Esc ou tocando fora)
export function Janela({ titulo, aoFechar, children, largura = 440 }) {
  useEffect(() => {
    const esc = e => e.key === 'Escape' && aoFechar()
    document.addEventListener('keydown', esc)
    document.body.classList.add('com-janela')
    return () => { document.removeEventListener('keydown', esc); document.body.classList.remove('com-janela') }
  }, [aoFechar])
  return (
    <div className="fundo-janela" onMouseDown={e => e.target === e.currentTarget && aoFechar()}>
      <div className="janela" style={{ maxWidth: largura }} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="janela-topo">
          <h3>{titulo}</h3>
          <BotaoIcone icone={X} titulo="Fechar" aoClicar={aoFechar} />
        </div>
        <div className="janela-corpo">{children}</div>
      </div>
    </div>
  )
}

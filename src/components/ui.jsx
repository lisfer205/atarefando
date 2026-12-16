import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Upload, X } from 'lucide-react'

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

// Lista suspensa com caixas de marcar (uma ou mais opções). opcoes: [{ id, nome }], selecionados: [id]
export function SelecaoMultipla({ opcoes, selecionados, aoAlternar, vazio = 'Nenhuma', desabilitado }) {
  const [aberta, setAberta] = useState(null)   // null = fechada; senão a posição da lista na tela
  const caixa = useRef(null)
  function abrir() {
    if (aberta) return setAberta(null)
    const r = caixa.current.getBoundingClientRect()
    const embaixo = innerHeight - r.bottom > 240 || r.top < 240
    setAberta({ left: r.left, minWidth: r.width, ...(embaixo ? { top: r.bottom + 4 } : { bottom: innerHeight - r.top + 4 }) })
  }
  const estaAberta = Boolean(aberta)
  useEffect(() => {
    if (!estaAberta) return
    const fechar = () => setAberta(null)
    const fora = e => !caixa.current?.contains(e.target) && fechar()
    const esc = e => e.key === 'Escape' && fechar()
    // a lista fica parada na tela: rolou a página (fora da lista) ou mudou o tamanho, fecha
    const rolou = e => !caixa.current?.contains(e.target) && fechar()
    document.addEventListener('mousedown', fora)
    document.addEventListener('keydown', esc)
    addEventListener('scroll', rolou, true)
    addEventListener('resize', fechar)
    return () => {
      document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc)
      removeEventListener('scroll', rolou, true); removeEventListener('resize', fechar)
    }
  }, [estaAberta])
  const nomes = opcoes.filter(o => selecionados.includes(o.id)).map(o => o.nome)
  return (
    <div className="selecao-multipla" ref={caixa}>
      <button type="button" className="selecao-botao" onClick={abrir} disabled={desabilitado} aria-expanded={Boolean(aberta)}>
        <span className={nomes.length ? '' : 'sutil'}>{nomes.length ? nomes.join(', ') : vazio}</span>
        <ChevronDown size={16} />
      </button>
      {aberta && (
        <div className="selecao-lista" role="listbox" aria-multiselectable="true" style={aberta}>
          {!opcoes.length && <p className="pequeno sutil">Nenhuma opção.</p>}
          {opcoes.map(o => {
            const marcado = selecionados.includes(o.id)
            return (
              <label key={o.id} className="check">
                <input type="checkbox" checked={marcado} onChange={() => aoAlternar(o.id, !marcado)} /> {o.nome}
              </label>
            )
          })}
        </div>
      )}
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

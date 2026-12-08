import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { ArquivoEscolhido, EnviarArquivo, Janela } from './ui'
import { VERSAO } from './Configuracoes'
import { dataHora } from '../lib/lancamento'

export const TIPOS_FEEDBACK = { problema: '🐞 Problema', ideia: '💡 Ideia' }
export const SITUACOES_FEEDBACK = { novo: 'Novo', em_analise: 'Em análise', feito: 'Feito', nao_vai_ser_feito: 'Não vai ser feito' }

// "Celular Android · Chrome · 412×915"
function dispositivo() {
  const ua = navigator.userAgent
  const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'Mac' : 'Outro'
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Outro'
  const tipo = /Mobi|Android|iPhone/i.test(ua) ? 'Celular' : 'PC'
  const app = matchMedia('(display-mode: standalone)').matches ? ' · app instalado' : ''
  return `${tipo} ${so} · ${nav} · ${innerWidth}×${innerHeight}${app}`
}

// Diminui a foto antes de enviar (máx. 1600 px, JPEG): um print de celular cai para ~200 KB
async function reduzirImagem(arquivo, max = 1600) {
  const img = await createImageBitmap(arquivo)
  const escala = Math.min(1, max / Math.max(img.width, img.height))
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * escala), height: Math.round(img.height * escala) })
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82))
}

export default function EnviarFeedback({ aoFechar }) {
  const { usuario } = useAuth()
  const local = useLocation()
  const [aba, setAba] = useState('novo')
  const [tipo, setTipo] = useState('problema')
  const [texto, setTexto] = useState('')
  const [foto, setFoto] = useState(null)        // { arquivo, url }
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [enviado, setEnviado] = useState(false)
  const [meus, setMeus] = useState(null)

  useEffect(() => () => foto?.url && URL.revokeObjectURL(foto.url), [foto])
  useEffect(() => {
    if (aba === 'meus') {
      supabase.from('feedbacks').select('*').eq('usuario_id', usuario.id).order('criado_em', { ascending: false }).limit(30)
        .then(({ data }) => setMeus(data ?? []))
    }
  }, [aba, usuario.id])

  function escolherFoto(arq) {
    if (!arq.type.startsWith('image/')) return setErro('Escolha uma imagem (print ou foto).')
    setErro('')
    setFoto({ arquivo: arq, url: URL.createObjectURL(arq) })
  }

  async function enviar(e) {
    e.preventDefault()
    if (!texto.trim()) return setErro(tipo === 'problema' ? 'Conte o que aconteceu.' : 'Conte a sua ideia.')
    setEnviando(true); setErro('')
    let anexo = null
    if (foto) {
      const blob = await reduzirImagem(foto.arquivo).catch(() => foto.arquivo)
      anexo = `${usuario.id}/${Date.now()}.jpg`
      const { error } = await supabase.storage.from('feedback').upload(anexo, blob, { contentType: 'image/jpeg' })
      if (error) { setEnviando(false); return setErro(`Não consegui enviar a imagem: ${msgErro(error)}`) }
    }
    const { error } = await supabase.from('feedbacks').insert({
      tipo, texto: texto.trim(), tela: local.pathname, versao: VERSAO, dispositivo: dispositivo(), anexo,
    })
    setEnviando(false)
    if (error) return setErro(msgErro(error))
    setEnviado(true)
  }

  return (
    <Janela titulo="Problema ou ideia" aoFechar={aoFechar} largura={480}>
      <div className="segmentos" style={{ marginBottom: '.8rem' }}>
        <button type="button" className={aba === 'novo' ? 'ligado' : ''} onClick={() => setAba('novo')}>Enviar</button>
        <button type="button" className={aba === 'meus' ? 'ligado' : ''} onClick={() => setAba('meus')}>Meus envios</button>
      </div>

      {aba === 'novo' && (enviado ? (
        <div className="ok">
          <p>Recebido, obrigado! Você acompanha a resposta em <b>Meus envios</b>.</p>
          <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
        </div>
      ) : (
        <form onSubmit={enviar}>
          <div className="segmentos" style={{ marginBottom: '.6rem' }}>
            {Object.entries(TIPOS_FEEDBACK).map(([k, v]) => (
              <button type="button" key={k} className={tipo === k ? 'ligado' : ''} onClick={() => setTipo(k)}>{v}</button>
            ))}
          </div>
          <label>{tipo === 'problema' ? 'O que aconteceu? O que você esperava?' : 'Qual é a ideia?'}
            <textarea rows="4" value={texto} onChange={e => setTexto(e.target.value)} autoFocus />
          </label>
          <p className="pequeno sutil">Print ou foto (opcional)</p>
          {foto ? (
            <div className="anexo-previa">
              <img src={foto.url} alt="Anexo" />
              <ArquivoEscolhido nome={foto.arquivo.name} aoTirar={() => setFoto(null)} />
            </div>
          ) : (
            <EnviarArquivo aceitar="image/*" texto="Toque para tirar foto ou escolher um print" dica="Imagem (JPG ou PNG)" aoEscolher={escolherFoto} />
          )}
          <p className="pequeno sutil">Vai junto, sem você precisar escrever: a tela em que você está ({local.pathname}), a versão do app e o aparelho.</p>
          {erro && <p className="erro">{erro}</p>}
          <button disabled={enviando} className="grande">{enviando ? 'Enviando…' : 'Enviar'}</button>
        </form>
      ))}

      {aba === 'meus' && (!meus ? <p>Carregando…</p> : !meus.length ? <p className="sutil">Você ainda não enviou nada.</p> : (
        <div className="lista-feedback">
          {meus.map(f => (
            <div key={f.id} className="cartao">
              <div className="lanc-topo">
                <span className="pequeno">{TIPOS_FEEDBACK[f.tipo]} · {dataHora(f.criado_em)}</span>
                <span className={`status fb-${f.status}`}>{SITUACOES_FEEDBACK[f.status]}</span>
              </div>
              <p>{f.texto}</p>
              {f.resposta && <p className="resposta"><b>Resposta:</b> {f.resposta}</p>}
            </div>
          ))}
        </div>
      ))}
    </Janela>
  )
}

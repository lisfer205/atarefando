import { useCallback, useEffect, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { dataHora } from '../lib/lancamento'
import { TIPOS_FEEDBACK, SITUACOES_FEEDBACK } from '../components/EnviarFeedback'

export default function Feedbacks() {
  const [filtro, setFiltro] = useState('abertos')
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    let q = supabase.from('feedbacks').select('*, usuarios!feedbacks_usuario_id_fkey(nome)').order('criado_em', { ascending: false }).limit(200)
    if (filtro === 'abertos') q = q.in('status', ['novo', 'em_analise'])
    const { data, error } = await q
    if (error) return setErro(msgErro(error))
    setLista(data)
  }, [filtro])
  useEffect(() => { carregar() }, [carregar])

  return (
    <>
      <h2>Feedbacks</h2>
      <div className="segmentos" style={{ maxWidth: 320, marginBottom: '1rem' }}>
        <button type="button" className={filtro === 'abertos' ? 'ligado' : ''} onClick={() => setFiltro('abertos')}>Abertos</button>
        <button type="button" className={filtro === 'todos' ? 'ligado' : ''} onClick={() => setFiltro('todos')}>Todos</button>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {!lista ? <p>Carregando…</p> : !lista.length ? <p className="cartao">Nada por aqui.</p> :
        lista.map(f => <Item key={f.id} f={f} recarregar={carregar} setErro={setErro} />)}
    </>
  )
}

function Item({ f, recarregar, setErro }) {
  const [status, setStatus] = useState(f.status)
  const [resposta, setResposta] = useState(f.resposta ?? '')
  const [imagem, setImagem] = useState(null)
  const mudou = status !== f.status || resposta !== (f.resposta ?? '')

  useEffect(() => {
    if (!f.anexo) return
    supabase.storage.from('feedback').createSignedUrl(f.anexo, 3600).then(({ data }) => setImagem(data?.signedUrl ?? null))
  }, [f.anexo])

  async function salvar() {
    const { error } = await supabase.from('feedbacks').update({ status, resposta: resposta.trim() || null }).eq('id', f.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  return (
    <div className={`cartao feedback fb-${f.tipo}`}>
      <div className="lanc-topo">
        <span className="etiqueta">{TIPOS_FEEDBACK[f.tipo]}</span>
        <span className="sutil pequeno">{f.usuarios?.nome} · {dataHora(f.criado_em)}</span>
        <span className={`status fb-${f.status}`}>{SITUACOES_FEEDBACK[f.status]}</span>
      </div>
      <p className="texto-feedback">{f.texto}</p>
      {imagem && <a href={imagem} target="_blank" rel="noreferrer"><img className="anexo-feedback" src={imagem} alt="Anexo" /></a>}
      <p className="pequeno sutil">Tela {f.tela} · {f.dispositivo} · versão {f.versao}</p>
      <div className="linha">
        <label>Situação
          <select value={status} onChange={e => setStatus(e.target.value)}>
            {Object.entries(SITUACOES_FEEDBACK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label style={{ flex: 3 }}>Resposta (quem mandou vê)
          <input value={resposta} onChange={e => setResposta(e.target.value)} placeholder="Ex.: corrigido na versão de hoje" />
        </label>
        <button onClick={salvar} disabled={!mudou}>Salvar</button>
      </div>
    </div>
  )
}

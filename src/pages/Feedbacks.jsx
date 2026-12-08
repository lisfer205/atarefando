import { useCallback, useEffect, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { BotaoIcone } from '../components/ui'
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
  const { gestor } = useAuth()
  const [editando, setEditando] = useState(null)   // { tipo, texto }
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

  async function salvarEdicao() {
    if (!editando.texto.trim()) return setErro('O texto não pode ficar vazio.')
    const { error } = await supabase.from('feedbacks').update({ tipo: editando.tipo, texto: editando.texto.trim() }).eq('id', f.id)
    if (error) return setErro(msgErro(error))
    setEditando(null)
    recarregar()
  }

  async function excluir() {
    const aviso = f.anexo ? ' A imagem anexada também é apagada.' : ''
    if (!confirm(`Excluir este feedback de ${f.usuarios?.nome ?? 'alguém'}?${aviso} Não dá para desfazer.`)) return
    if (f.anexo) {
      const { error } = await supabase.storage.from('feedback').remove([f.anexo])
      if (error) return setErro(`Não consegui apagar a imagem: ${msgErro(error)}`)
    }
    const { error } = await supabase.from('feedbacks').delete().eq('id', f.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  return (
    <div className={`cartao feedback fb-${f.tipo}`}>
      <div className="lanc-topo">
        <span className="etiqueta">{TIPOS_FEEDBACK[f.tipo]}</span>
        <span className="sutil pequeno">{f.usuarios?.nome} · {dataHora(f.criado_em)}</span>
        <span className={`status fb-${f.status}`}>{SITUACOES_FEEDBACK[f.status]}</span>
        {gestor && !editando && (
          <>
            <BotaoIcone icone={Pencil} titulo="Editar" aoClicar={() => setEditando({ tipo: f.tipo, texto: f.texto })} />
            <BotaoIcone icone={Trash2} titulo="Excluir" perigo aoClicar={excluir} />
          </>
        )}
      </div>
      {editando ? (
        <div className="painel">
          <div className="segmentos" style={{ maxWidth: 320, marginBottom: '.5rem' }}>
            {Object.entries(TIPOS_FEEDBACK).map(([k, v]) => (
              <button type="button" key={k} className={editando.tipo === k ? 'ligado' : ''} onClick={() => setEditando({ ...editando, tipo: k })}>{v}</button>
            ))}
          </div>
          <textarea rows="4" value={editando.texto} onChange={e => setEditando({ ...editando, texto: e.target.value })} style={{ width: '100%' }} />
          <div className="acoes">
            <button className="mini" onClick={salvarEdicao}>Salvar</button>
            <button className="mini secundario" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </div>
      ) : <p className="texto-feedback">{f.texto}</p>}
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

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { BotaoIcone, Chave, Janela } from '../components/ui'
import { CARGOS } from '../lib/lancamento'

const EXPLICA_CARGO = {
  membro: 'Lança nas obras dele; não aprova. Depois que o líder aprova, só sugere correções.',
  lider: 'Aprova os lançamentos dos membros das obras ligadas a ele. Os lançamentos dele vão direto para o gestor.',
  gestor: 'Dá a aprovação final (o que conta no Relatório) e decide as sugestões de ajuste na base das obras.',
}

// Perfis (conjuntos de permissões) e exceções por pessoa — como no Bora Instal
export default function Permissoes() {
  const { recarregarUsuario } = useAuth()
  const [aba, setAba] = useState('perfis')
  const [catalogo, setCatalogo] = useState([])
  const [perfis, setPerfis] = useState(null)
  const [usuarios, setUsuarios] = useState([])
  const [excecoes, setExcecoes] = useState([])
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    const [c, p, u, e] = await Promise.all([
      supabase.from('permissoes').select('*').order('ordem'),
      supabase.from('perfis').select('*').order('tudo', { ascending: false }).order('nome'),
      supabase.from('usuarios').select('id,nome,login,perfil_id,ativo').order('nome'),
      supabase.from('usuario_permissoes').select('*'),
    ])
    const falha = c.error || p.error || u.error || e.error
    if (falha) return setErro(msgErro(falha))
    setCatalogo(c.data); setPerfis(p.data); setUsuarios(u.data); setExcecoes(e.data)
    recarregarUsuario()
  }, [recarregarUsuario])
  useEffect(() => { carregar() }, [carregar])

  const grupos = useMemo(() => {
    const g = new Map()
    for (const p of catalogo) { if (!g.has(p.grupo)) g.set(p.grupo, []); g.get(p.grupo).push(p) }
    return [...g]
  }, [catalogo])

  if (!perfis) return <p>Carregando…</p>
  return (
    <>
      <h2>Permissões</h2>
      <p className="sutil pequeno">Cada pessoa tem um perfil (conjunto de permissões) e pode ter exceções: ganhar ou perder uma permissão só para ela. As permissões são conferidas no banco, não só nas telas.</p>
      <div className="segmentos" style={{ maxWidth: 380, marginBottom: '1rem' }}>
        <button type="button" className={aba === 'perfis' ? 'ligado' : ''} onClick={() => setAba('perfis')}>Perfis</button>
        <button type="button" className={aba === 'pessoas' ? 'ligado' : ''} onClick={() => setAba('pessoas')}>Exceções por pessoa</button>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {aba === 'perfis'
        ? <Perfis perfis={perfis} usuarios={usuarios} grupos={grupos} catalogo={catalogo} recarregar={carregar} setErro={setErro} />
        : <Pessoas perfis={perfis} usuarios={usuarios} grupos={grupos} catalogo={catalogo} excecoes={excecoes} recarregar={carregar} setErro={setErro} />}
    </>
  )
}

// ---------------------------------------------------------------------------
function Perfis({ perfis, usuarios, grupos, catalogo, recarregar, setErro }) {
  const [selId, setSelId] = useState(perfis[0]?.id)
  const [novo, setNovo] = useState(null)          // { nome, copiar }
  const [excluindo, setExcluindo] = useState(null) // { perfil, para }
  const sel = perfis.find(p => p.id === selId) ?? perfis[0]
  const pessoas = id => usuarios.filter(u => u.perfil_id === id)

  async function alternar(chave, ligar) {
    setErro('')
    const permissoes = ligar ? [...sel.permissoes, chave] : sel.permissoes.filter(c => c !== chave)
    const { error } = await supabase.from('perfis').update({ permissoes }).eq('id', sel.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  async function mudarCargo(cargo) {
    setErro('')
    const { error } = await supabase.from('perfis').update({ cargo }).eq('id', sel.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  async function renomear() {
    const nome = prompt('Novo nome do perfil:', sel.nome)
    if (!nome?.trim() || nome.trim() === sel.nome) return
    const { error } = await supabase.from('perfis').update({ nome: nome.trim() }).eq('id', sel.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  async function criar(e) {
    e.preventDefault()
    const base = perfis.find(p => p.id === +novo.copiar)
    const permissoes = base ? (base.tudo ? catalogo.map(c => c.chave).filter(c => c !== 'permissoes') : base.permissoes) : []
    const { data, error } = await supabase.from('perfis').insert({ nome: novo.nome.trim(), permissoes, cargo: base?.cargo ?? 'membro' }).select('id').single()
    if (error) return setErro(msgErro(error))
    setNovo(null); setSelId(data.id); recarregar()
  }

  async function excluir() {
    const { perfil, para } = excluindo
    const gente = pessoas(perfil.id)
    if (gente.length) {
      if (!para) return setErro('Escolha para qual perfil as pessoas vão.')
      const { error } = await supabase.from('usuarios').update({ perfil_id: +para }).in('id', gente.map(u => u.id))
      if (error) return setErro(msgErro(error))
    }
    const { error } = await supabase.from('perfis').delete().eq('id', perfil.id)
    if (error) return setErro(msgErro(error))
    setExcluindo(null); setSelId(perfis[0].id); recarregar()
  }

  return (
    <div className="permissoes">
      <aside className="cartao lista-perfis">
        {perfis.map(p => (
          <button type="button" key={p.id} className={`perfil-item ${p.id === sel.id ? 'sel' : ''}`} onClick={() => setSelId(p.id)}>
            <span>{p.nome}</span>
            <small>{pessoas(p.id).length} pessoa(s)</small>
          </button>
        ))}
        <button type="button" className="secundario" onClick={() => setNovo({ nome: '', copiar: '' })}><Plus size={16} /> Novo perfil</button>
      </aside>

      <section className="cartao">
        <div className="lanc-topo">
          <h3 style={{ margin: 0 }}>{sel.nome}</h3>
          <BotaoIcone icone={Pencil} titulo="Renomear" aoClicar={renomear} />
          {!sel.tudo && <BotaoIcone icone={Copy} titulo="Criar um perfil a partir deste" aoClicar={() => setNovo({ nome: `${sel.nome} (cópia)`, copiar: sel.id })} />}
          {!sel.tudo && <BotaoIcone icone={Trash2} titulo="Excluir perfil" perigo aoClicar={() => setExcluindo({ perfil: sel, para: '' })} />}
        </div>
        <p className="pequeno sutil">
          {sel.tudo ? 'O perfil Gestor tem todas as permissões, sempre. É o único que gerencia perfis e permissões.'
            : `${pessoas(sel.id).map(u => u.nome.split(' ')[0]).join(', ') || 'Ninguém neste perfil.'}`}
        </p>
        <div className="cargo-perfil">
          <label>Cargo na aprovação
            <select value={sel.cargo} disabled={sel.tudo} onChange={e => mudarCargo(e.target.value)}>
              {Object.entries(CARGOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <p className="pequeno sutil">{EXPLICA_CARGO[sel.cargo]}</p>
        </div>
        {grupos.map(([grupo, itens]) => (
          <div key={grupo} className="grupo-perm">
            <h4>{grupo}</h4>
            {itens.map(p => {
              const ligado = sel.tudo || sel.permissoes.includes(p.chave)
              const travada = sel.tudo || p.chave === 'permissoes'
              return (
                <div key={p.chave} className="perm">
                  <Chave ligado={ligado} desabilitado={travada} aoMudar={v => alternar(p.chave, v)}
                    titulo={p.chave === 'permissoes' && !sel.tudo ? 'Exclusiva do perfil Gestor' : undefined} />
                  <div>
                    <span>{p.rotulo}</span>
                    {p.ajuda && <small>{p.ajuda}</small>}
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </section>

      {novo && (
        <Janela titulo="Novo perfil" aoFechar={() => setNovo(null)}>
          <form onSubmit={criar}>
            <label>Nome do perfil<input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Ex.: Encarregado" required autoFocus /></label>
            <label>Começar com as permissões de
              <select value={novo.copiar} onChange={e => setNovo({ ...novo, copiar: e.target.value })}>
                <option value="">Nenhuma (vazio)</option>
                {perfis.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
            <button>Criar perfil</button>
          </form>
        </Janela>
      )}

      {excluindo && (
        <Janela titulo={`Excluir o perfil ${excluindo.perfil.nome}`} aoFechar={() => setExcluindo(null)}>
          {pessoas(excluindo.perfil.id).length > 0 ? (
            <label>{pessoas(excluindo.perfil.id).length} pessoa(s) estão neste perfil. Passar para:
              <select value={excluindo.para} onChange={e => setExcluindo({ ...excluindo, para: e.target.value })}>
                <option value="">Escolha…</option>
                {perfis.filter(p => p.id !== excluindo.perfil.id).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
          ) : <p>Ninguém está neste perfil.</p>}
          <div className="acoes">
            <button className="perigo-cheio" onClick={excluir}>Excluir perfil</button>
            <button className="secundario" onClick={() => setExcluindo(null)}>Cancelar</button>
          </div>
        </Janela>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
const EFEITOS = { '': 'Do perfil', dar: 'Dar', retirar: 'Retirar' }

function Pessoas({ perfis, usuarios, grupos, excecoes, recarregar, setErro }) {
  const [uid, setUid] = useState('')
  const u = usuarios.find(x => x.id === uid)
  const perfil = u && perfis.find(p => p.id === u.perfil_id)
  const doPerfil = chave => perfil?.tudo || perfil?.permissoes.includes(chave)
  const excecao = chave => excecoes.find(e => e.usuario_id === uid && e.permissao === chave)?.efeito ?? ''

  async function mudar(chave, efeito) {
    setErro('')
    const { error } = efeito
      ? await supabase.from('usuario_permissoes').upsert({ usuario_id: uid, permissao: chave, efeito })
      : await supabase.from('usuario_permissoes').delete().eq('usuario_id', uid).eq('permissao', chave)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  const comExcecao = usuarios.filter(x => excecoes.some(e => e.usuario_id === x.id))
  return (
    <>
      <div className="linha">
        <label>Pessoa
          <select value={uid} onChange={e => setUid(e.target.value)}>
            <option value="">Escolha…</option>
            {usuarios.map(x => <option key={x.id} value={x.id}>{x.nome} ({perfis.find(p => p.id === x.perfil_id)?.nome})</option>)}
          </select>
        </label>
      </div>
      {!u && comExcecao.length > 0 && <p className="pequeno sutil">Com exceções hoje: {comExcecao.map(x => x.nome).join(', ')}.</p>}
      {u && (
        <section className="cartao">
          <h3>{u.nome} <span className="sutil pequeno">perfil {perfil?.nome}</span></h3>
          <p className="pequeno sutil">"Do perfil" segue o perfil. "Dar" e "Retirar" valem só para esta pessoa.</p>
          {grupos.map(([grupo, itens]) => (
            <div key={grupo} className="grupo-perm">
              <h4>{grupo}</h4>
              {itens.map(p => {
                const ex = excecao(p.chave)
                const efetiva = ex === 'dar' || (ex !== 'retirar' && doPerfil(p.chave))
                const bloqueada = p.chave === 'permissoes' || (perfil?.tudo && p.chave === 'usuarios')
                return (
                  <div key={p.chave} className={`perm ${ex ? 'com-excecao' : ''}`}>
                    <span className={`efetiva ${efetiva ? 'sim' : ''}`}>{efetiva ? '✓' : '—'}</span>
                    <div>
                      <span>{p.rotulo}</span>
                      <small>Perfil: {doPerfil(p.chave) ? 'tem' : 'não tem'}</small>
                    </div>
                    <div className="segmentos mini-seg">
                      {Object.entries(EFEITOS).map(([k, v]) => (
                        <button type="button" key={k} className={ex === k ? 'ligado' : ''} disabled={bloqueada && k !== ''}
                          onClick={() => ex !== k && mudar(p.chave, k)}>{v}</button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </section>
      )}
    </>
  )
}

import { useEffect, useState } from 'react'
import { Pencil, X } from 'lucide-react'
import { supabase, clienteSemSessao, emailDoLogin, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { BotaoIcone, Chave, SelecaoMultipla } from '../components/ui'

export default function Usuarios() {
  const { usuario: eu, pode } = useAuth()
  const mudaPerfil = pode('permissoes')
  const [usuarios, setUsuarios] = useState(null)
  const [perfis, setPerfis] = useState([])
  const [obras, setObras] = useState([])
  const [vinculos, setVinculos] = useState([])
  const [novo, setNovo] = useState({ nome: '', login: '', pin: '', perfil_id: '', obras: [] })
  const [editando, setEditando] = useState(null)   // { id, nome, login, pin }
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  const carregar = async () => {
    const [{ data: u }, { data: p }, { data: o }, { data: v }] = await Promise.all([
      supabase.from('usuarios').select('*').order('nome'),
      supabase.from('perfis').select('*').order('tudo', { ascending: false }).order('nome'),
      supabase.from('obras').select('id,nome').eq('ativa', true).order('nome'),
      supabase.from('usuario_obra').select('*'),
    ])
    setUsuarios(u ?? []); setPerfis(p ?? []); setObras(o ?? []); setVinculos(v ?? [])
    setNovo(n => n.perfil_id ? n : { ...n, perfil_id: (p ?? []).find(x => x.nome === 'Líder')?.id ?? (p ?? []).find(x => !x.tudo)?.id ?? '' })
  }
  useEffect(() => { carregar() }, [])

  const perfilDe = u => perfis.find(p => p.id === u.perfil_id)
  const todasAsObras = p => p?.tudo || p?.permissoes.includes('todas_obras')

  async function criar(e) {
    e.preventDefault()
    setErro(''); setAviso('')
    const login = novo.login.trim().toLowerCase()
    if (!/^[a-z0-9._-]{3,}$/.test(login)) return setErro('Usuário: só letras minúsculas, números, ponto ou traço (mínimo 3).')
    if (novo.pin.length < 6) return setErro('O PIN precisa ter pelo menos 6 caracteres.')
    // cria a conta de acesso sem derrubar a sessão de quem está cadastrando
    const { data, error } = await clienteSemSessao().auth.signUp({ email: emailDoLogin(login), password: novo.pin })
    if (error) return setErro(msgErro(error))
    if (!data.user?.id) return setErro('O Supabase não devolveu o usuário. Confira se a confirmação de e-mail está desligada.')
    const { error: e2 } = await supabase.from('usuarios').insert({ id: data.user.id, nome: novo.nome.trim(), login, perfil_id: +novo.perfil_id })
    if (e2) return setErro(msgErro(e2))
    if (novo.obras.length && !todasAsObras(perfis.find(p => p.id === +novo.perfil_id))) {
      const { error: e3 } = await supabase.from('usuario_obra').insert(novo.obras.map(obra_id => ({ usuario_id: data.user.id, obra_id })))
      if (e3) return setErro(`Usuário criado, mas as obras não foram ligadas: ${msgErro(e3)}`)
    }
    setAviso(`Usuário "${login}" criado. Passe o PIN para ${novo.nome.trim()} pessoalmente.`)
    setNovo({ ...novo, nome: '', login: '', pin: '', obras: [] })
    carregar()
  }

  async function alternarObra(u, obraId, ligar) {
    setErro('')
    const { error } = !ligar
      ? await supabase.from('usuario_obra').delete().eq('usuario_id', u.id).eq('obra_id', obraId)
      : await supabase.from('usuario_obra').insert({ usuario_id: u.id, obra_id: obraId })
    if (error) return setErro(msgErro(error))
    carregar()
  }

  async function mudar(u, campos) {
    setErro('')
    const { error } = await supabase.from('usuarios').update(campos).eq('id', u.id)
    if (error) return setErro(msgErro(error))
    carregar()
  }

  async function salvarEdicao() {
    setErro(''); setAviso('')
    const u = usuarios.find(x => x.id === editando.id)
    const nome = editando.nome.trim(), login = editando.login.trim().toLowerCase(), pin = editando.pin
    if (!nome) return setErro('Informe o nome.')
    if (pin && pin.length < 6) return setErro('O PIN precisa ter pelo menos 6 caracteres.')
    if (nome !== u.nome) {
      const { error } = await supabase.from('usuarios').update({ nome }).eq('id', u.id)
      if (error) return setErro(msgErro(error))
    }
    if (login !== u.login || pin) {
      const { error } = await supabase.rpc('gestor_alterar_acesso', {
        p_usuario: u.id, p_login: login !== u.login ? login : null, p_pin: pin || null,
      })
      if (error) return setErro(msgErro(error))
    }
    const mudou = [nome !== u.nome && 'nome', login !== u.login && `usuário (agora "${login}")`, pin && 'PIN'].filter(Boolean)
    setAviso(mudou.length ? `${u.nome}: ${mudou.join(', ')} alterado(s).${pin ? ' Passe o novo PIN pessoalmente.' : ''}` : 'Nada mudou.')
    setEditando(null)
    carregar()
  }

  if (!usuarios) return <p>Carregando…</p>
  return (
    <>
      <h2>Usuários</h2>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="ok">{aviso}</p>}
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Obras</th><th>Situação</th><th></th></tr></thead>
          <tbody>
            {usuarios.map(u => editando?.id === u.id ? (
              <tr key={u.id}>
                <td><input value={editando.nome} onChange={e => setEditando({ ...editando, nome: e.target.value })} /></td>
                <td><input value={editando.login} onChange={e => setEditando({ ...editando, login: e.target.value })} autoCapitalize="none" /></td>
                <td colSpan={3}>
                  <input value={editando.pin} onChange={e => setEditando({ ...editando, pin: e.target.value })}
                    placeholder="Novo PIN (vazio = não muda)" inputMode="numeric" style={{ width: '100%' }} />
                </td>
                <td className="acoes">
                  <button className="mini" onClick={salvarEdicao}>Salvar</button>
                  <BotaoIcone icone={X} titulo="Cancelar" aoClicar={() => setEditando(null)} />
                </td>
              </tr>
            ) : (
              <tr key={u.id} className={u.ativo ? '' : 'inativa'}>
                <td>{u.nome}</td>
                <td>{u.login}</td>
                <td>
                  {mudaPerfil && u.id !== eu.id ? (
                    <select value={u.perfil_id} onChange={e => mudar(u, { perfil_id: +e.target.value })}>
                      {perfis.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    </select>
                  ) : perfilDe(u)?.nome}
                </td>
                <td>
                  {todasAsObras(perfilDe(u)) ? <span className="sutil">todas (pelo perfil)</span> : (
                    <SelecaoMultipla opcoes={obras} vazio="Nenhuma obra"
                      selecionados={vinculos.filter(v => v.usuario_id === u.id).map(v => v.obra_id)}
                      aoAlternar={(obraId, ligar) => alternarObra(u, obraId, ligar)} />
                  )}
                </td>
                <td><Chave ligado={u.ativo} aoMudar={v => mudar(u, { ativo: v })} rotulo="Ativo" rotuloDesligado="Bloqueado" desabilitado={u.id === eu.id} /></td>
                <td><BotaoIcone icone={Pencil} titulo="Editar nome, usuário e PIN" aoClicar={() => setEditando({ id: u.id, nome: u.nome, login: u.login, pin: '' })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form className="cartao" onSubmit={criar}>
        <h3>Novo usuário</h3>
        <div className="linha">
          <label>Nome<input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Nome do usuário" required /></label>
          <label>Usuário<input value={novo.login} onChange={e => setNovo({ ...novo, login: e.target.value })} placeholder="nome.sobrenome (usado no login)" autoCapitalize="none" required /></label>
          <label>PIN (6+ dígitos)<input value={novo.pin} onChange={e => setNovo({ ...novo, pin: e.target.value })} inputMode="numeric" placeholder="Ex.: 6 números" required /></label>
          <label>Perfil
            <select value={novo.perfil_id} onChange={e => setNovo({ ...novo, perfil_id: e.target.value })} required>
              {perfis.filter(p => mudaPerfil || !p.tudo).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </label>
          {!todasAsObras(perfis.find(p => p.id === +novo.perfil_id)) && (
            <div className="campo">Obras
              <SelecaoMultipla opcoes={obras} vazio="Escolha as obras" selecionados={novo.obras}
                aoAlternar={(id, ligar) => setNovo(n => ({ ...n, obras: ligar ? [...n.obras, id] : n.obras.filter(x => x !== id) }))} />
            </div>
          )}
        </div>
        <button>Criar</button>
      </form>
    </>
  )
}

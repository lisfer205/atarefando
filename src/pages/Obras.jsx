import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'

export default function Obras() {
  const { pode } = useAuth()
  const gestor = pode('cad_obras')
  const [obras, setObras] = useState(null)
  const [nova, setNova] = useState({ nome: '', cidade: '' })
  const [erro, setErro] = useState('')

  const carregar = () =>
    supabase.from('obras').select('*').order('nome').then(({ data, error }) => {
      if (error) setErro(msgErro(error))
      setObras(data ?? [])
    })
  useEffect(() => { carregar() }, [])

  async function criar(e) {
    e.preventDefault()
    setErro('')
    const { error } = await supabase.from('obras').insert({
      nome: nova.nome.trim(), cidade: nova.cidade.trim() || null,
    })
    if (error) return setErro(msgErro(error))
    setNova({ nome: '', cidade: '' })
    carregar()
  }

  if (!obras) return <p>Carregando…</p>
  return (
    <>
      <h2>Obras</h2>
      {erro && <p className="erro">{erro}</p>}
      {obras.length === 0 && <p className="sutil">{gestor ? 'Nenhuma obra cadastrada.' : 'Você ainda não está vinculado a nenhuma obra. Fale com o gestor.'}</p>}
      <div className="grade-cartoes">
        {obras.map(o => (
          <Link key={o.id} to={`/obras/${o.id}`} className={`cartao obra ${o.ativa ? '' : 'inativa'}`}>
            <strong>{o.nome}</strong>
            <span className="sutil">{o.cidade || ''}{o.ativa ? '' : ' · encerrada'}</span>
          </Link>
        ))}
      </div>

      {gestor && (
        <form className="cartao linha-form" onSubmit={criar}>
          <h3>Nova obra</h3>
          <input placeholder="Nome da obra" value={nova.nome} onChange={e => setNova({ ...nova, nome: e.target.value })} required />
          <input placeholder="Cidade" value={nova.cidade} onChange={e => setNova({ ...nova, cidade: e.target.value })} />
          <button>Cadastrar</button>
        </form>
      )}
    </>
  )
}

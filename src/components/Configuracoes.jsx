import { useEffect, useState } from 'react'
import { LogOut, RefreshCw } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { EscolhaTema } from '../lib/tema'
import { Janela } from './ui'

export const VERSAO = __VERSAO__
export const CHAVE_OBRA = 'atarefando-obra'

// Procura uma versão nova do app publicada; se houver, troca e recarrega
export async function buscarAtualizacao() {
  const r = await fetch(`${import.meta.env.BASE_URL}versao.json?${Date.now()}`, { cache: 'no-store' }).catch(() => null)
  const publicada = r?.ok ? (await r.json()).versao : null
  if (publicada && publicada === VERSAO) return false
  const reg = await navigator.serviceWorker?.getRegistration()
  if (reg) {
    await reg.update().catch(() => {})
    await new Promise(ok => {
      navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true })
      setTimeout(ok, 4000)
    })
  }
  location.reload()
  return true
}

export default function Configuracoes({ aoFechar }) {
  const { usuario, sair } = useAuth()
  const [obras, setObras] = useState([])
  const [obraPadrao, setObraPadrao] = useState(() => localStorage.getItem(CHAVE_OBRA) || '')
  const [pin, setPin] = useState({ aberto: false, novo: '', repetir: '' })
  const [msg, setMsg] = useState({ erro: '', ok: '' })
  const [buscando, setBuscando] = useState(false)

  useEffect(() => {
    supabase.from('obras').select('id,nome').eq('ativa', true).order('nome').then(({ data }) => setObras(data ?? []))
  }, [])

  function mudarObra(v) {
    setObraPadrao(v)
    v ? localStorage.setItem(CHAVE_OBRA, v) : localStorage.removeItem(CHAVE_OBRA)
  }

  async function salvarPin(e) {
    e.preventDefault()
    setMsg({ erro: '', ok: '' })
    if (pin.novo.length < 6) return setMsg({ erro: 'O PIN precisa ter pelo menos 6 caracteres.', ok: '' })
    if (pin.novo !== pin.repetir) return setMsg({ erro: 'Os dois PINs não conferem.', ok: '' })
    const { error } = await supabase.auth.updateUser({ password: pin.novo })
    if (error) return setMsg({ erro: msgErro(error), ok: '' })
    setPin({ aberto: false, novo: '', repetir: '' })
    setMsg({ erro: '', ok: 'PIN alterado. Use o novo PIN no próximo login.' })
  }

  async function atualizar() {
    setBuscando(true); setMsg({ erro: '', ok: '' })
    const trocou = await buscarAtualizacao()
    setBuscando(false)
    if (!trocou) setMsg({ erro: '', ok: 'Você já está na versão mais recente.' })
  }

  return (
    <Janela titulo="Configurações" aoFechar={aoFechar}>
      <section className="cfg">
        <div className="cfg-quem">
          <b>{usuario.nome}</b>
          <span className="sutil">{usuario.login} · {usuario.perfil_nome ?? usuario.perfil}</span>
        </div>
      </section>

      <section className="cfg">
        <h4>Tema</h4>
        <EscolhaTema />
      </section>

      <section className="cfg">
        <h4>Obra que abre no Lançar</h4>
        <select value={obraPadrao} onChange={e => mudarObra(e.target.value)}>
          <option value="">A última usada</option>
          {obras.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
        </select>
      </section>

      <section className="cfg">
        <h4>Meu PIN</h4>
        {!pin.aberto ? (
          <button type="button" className="secundario" onClick={() => setPin({ ...pin, aberto: true })}>Trocar meu PIN</button>
        ) : (
          <form onSubmit={salvarPin}>
            <label>Novo PIN (mínimo 6)<input type="password" inputMode="numeric" autoComplete="new-password" value={pin.novo}
              onChange={e => setPin({ ...pin, novo: e.target.value })} autoFocus /></label>
            <label>Repita o novo PIN<input type="password" inputMode="numeric" autoComplete="new-password" value={pin.repetir}
              onChange={e => setPin({ ...pin, repetir: e.target.value })} /></label>
            <div className="acoes">
              <button>Salvar PIN</button>
              <button type="button" className="secundario" onClick={() => setPin({ aberto: false, novo: '', repetir: '' })}>Cancelar</button>
            </div>
          </form>
        )}
      </section>

      {msg.erro && <p className="erro">{msg.erro}</p>}
      {msg.ok && <p className="ok">{msg.ok}</p>}

      <section className="cfg cfg-versao">
        <span className="sutil pequeno">Versão {VERSAO}</span>
        <button type="button" className="secundario" onClick={atualizar} disabled={buscando}>
          <RefreshCw size={16} className={buscando ? 'girando' : ''} /> {buscando ? 'Buscando…' : 'Buscar atualização'}
        </button>
      </section>

      <button type="button" className="sair" onClick={sair}><LogOut size={18} /> Sair</button>
    </Janela>
  )
}

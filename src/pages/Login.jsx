import { useState } from 'react'
import { supabase, emailDoLogin, msgErro } from '../lib/supabase'
import { BotaoTema } from '../lib/tema'

export default function Login() {
  const [login, setLogin] = useState('')
  const [pin, setPin] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)

  async function entrar(e) {
    e.preventDefault()
    setErro(''); setEnviando(true)
    const { error } = await supabase.auth.signInWithPassword({ email: emailDoLogin(login), password: pin })
    setEnviando(false)
    if (error) setErro(msgErro(error))
  }

  return (
    <div className="centro">
      <div className="login-tema"><BotaoTema /></div>
      <form className="cartao login" onSubmit={entrar}>
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="64" height="64" />
        <h1>A<b>tarefando</b></h1>
        <p className="sutil">Surya Instal · tarefas da mão de obra</p>
        <label>Usuário
          <input value={login} onChange={e => setLogin(e.target.value)} autoCapitalize="none" autoComplete="username" required />
        </label>
        <label>PIN ou senha
          <input type="password" value={pin} onChange={e => setPin(e.target.value)} autoComplete="current-password" required />
        </label>
        {erro && <p className="erro">{erro}</p>}
        <button disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
        <p className="sutil pequeno">Fica conectado neste aparelho até você sair.</p>
      </form>
    </div>
  )
}

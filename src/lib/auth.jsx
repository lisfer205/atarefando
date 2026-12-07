import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from './supabase'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [sessao, setSessao] = useState(undefined)   // undefined = carregando
  const [usuario, setUsuario] = useState(null)      // linha da tabela usuarios

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSessao(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSessao(s))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!sessao) { setUsuario(null); return }
    supabase.from('usuarios').select('*').eq('id', sessao.user.id).maybeSingle()
      .then(({ data }) => setUsuario(data ?? { semCadastro: true }))
  }, [sessao])

  const sair = () => supabase.auth.signOut()
  const gestor = usuario?.perfil === 'gestor'

  return <AuthCtx.Provider value={{ sessao, usuario, gestor, sair }}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)

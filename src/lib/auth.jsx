import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { supabase } from './supabase'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [sessao, setSessao] = useState(undefined)   // undefined = carregando
  const [usuario, setUsuario] = useState(null)      // linha de usuarios + perfil
  const [permissoes, setPermissoes] = useState(new Set())

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSessao(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSessao(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = sessao?.user?.id
  const carregar = useCallback(async () => {
    if (!uid) { setUsuario(null); setPermissoes(new Set()); return }
    const [{ data: u }, { data: p }] = await Promise.all([
      supabase.from('usuarios').select('*, perfis(nome, tudo, cargo)').eq('id', uid).maybeSingle(),
      supabase.rpc('minhas_permissoes'),
    ])
    setPermissoes(new Set(p ?? []))
    setUsuario(u ? { ...u, perfil_nome: u.perfis?.nome, gestor: Boolean(u.perfis?.tudo), cargo: u.perfis?.cargo ?? 'membro' } : { semCadastro: true })
  }, [uid])
  useEffect(() => { carregar() }, [carregar])

  const sair = () => supabase.auth.signOut()
  // a tela só esconde o que não pode; quem garante é o banco
  const pode = useCallback(chave => permissoes.has(chave), [permissoes])
  const gestor = Boolean(usuario?.gestor)
  // cargo na escada de aprovação: membro, lider ou gestor
  const cargo = usuario?.cargo ?? 'membro'

  return (
    <AuthCtx.Provider value={{ sessao, usuario, gestor, cargo, pode, permissoes, sair, recarregarUsuario: carregar }}>
      {children}
    </AuthCtx.Provider>
  )
}

export const useAuth = () => useContext(AuthCtx)

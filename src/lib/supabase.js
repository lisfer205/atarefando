import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configurado = Boolean(url && key)

export const supabase = configurado
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } })
  : null

// O login é por nome de usuário + PIN/senha. Por baixo, o Supabase usa e-mail: geramos um e-mail interno.
export const DOMINIO = 'atarefando.app'
export const emailDoLogin = login => `${login.trim().toLowerCase()}@${DOMINIO}`

// Cliente separado para o gestor criar contas sem perder a própria sessão
export function clienteSemSessao() {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'atarefando-cadastro' } })
}

// Mensagem de erro legível
export function msgErro(e) {
  if (!e) return ''
  const m = e.message || String(e)
  if (/Invalid login credentials/i.test(m)) return 'Usuário ou PIN incorretos.'
  if (/sem_sobreposicao|conflicting key value/i.test(m)) return 'Este colaborador já tem tarefa aberta ou outra tarefa nesse horário.'
  if (/duplicate key/i.test(m)) return 'Já existe um registro igual.'
  if (/row-level security/i.test(m)) return 'Você não tem permissão para isso.'
  return m
}

import { supabase } from './supabase'

export const TIPOS = {
  tarefa: 'Tarefa',
  retrabalho: 'Retrabalho',
  adicional: 'Adicional',
  improdutivo: 'Improdutivo',
  premio: 'Prêmio',
}

export const STATUS = {
  em_execucao: 'Em execução',
  concluido: 'Em aprovação',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
  cancelado: 'Cancelado',
  fechado: 'Fechado',
}

export const CARGOS = { membro: 'Membro', lider: 'Líder', gestor: 'Gestor' }

// Situação legível, com a etapa da escada: { texto, classe }
export function situacao(l) {
  if (l.status !== 'concluido') return { texto: STATUS[l.status], classe: l.status }
  if (l.etapa === 'devolvido') return { texto: 'Devolvido para correção', classe: 'devolvido' }
  if (l.etapa === 'lider') return { texto: 'Aguardando o líder', classe: 'concluido' }
  return { texto: l.aprovado_lider_nome ? `Aprovado por ${l.aprovado_lider_nome.split(' ')[0]} · aguardando o gestor` : 'Aguardando o gestor', classe: 'concluido' }
}

// O que muda entre o lançamento (de lancamentos_detalhe) e a proposta p (formato do editar_lancamento),
// em frases curtas: "Torre A · 501: 50% → 70%", "Entra: Caio (40%)"…
export function resumirMudancas(l, p, { locais = [], colaboradores = [] } = {}) {
  const r = []
  const pct = v => `${Number(v).toLocaleString('pt-BR')}%`
  const hr = iso => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  if (new Date(l.inicio).getTime() !== new Date(p.inicio).getTime() || new Date(l.termino).getTime() !== new Date(p.termino).getTime()) {
    r.push(`Horário: ${hr(l.inicio)}–${hora(l.termino)} → ${hr(p.inicio)}–${hora(p.termino)}`)
  }
  const nomeLocal = id => l.itens.find(i => i.local_id === id)?.local ?? locais.find(x => x.id === id)?.caminho ?? `local ${id}`
  const chave = i => `${i.tarefa_id}:${i.local_id}`
  const antes = new Map(l.itens.map(i => [chave(i), i])), depois = new Map((p.itens ?? []).map(i => [chave(i), i]))
  for (const [k, i] of antes) {
    if (!depois.has(k)) r.push(`Sai: ${nomeLocal(i.local_id)}`)
    else if (i.percentual != null && Number(depois.get(k).percentual) !== Number(i.percentual)) r.push(`${nomeLocal(i.local_id)}: ${pct(i.percentual)} → ${pct(depois.get(k).percentual)}`)
  }
  for (const [k, i] of depois) if (!antes.has(k)) r.push(`Entra: ${nomeLocal(i.local_id)}${i.percentual != null ? ` (${pct(i.percentual)})` : ''}`)
  const nomeColab = id => (l.colaboradores.find(c => c.id === id)?.nome ?? colaboradores.find(c => c.id === id)?.nome ?? `colaborador ${id}`).split(' ').slice(0, 2).join(' ')
  const ca = new Map(l.colaboradores.map(c => [c.id, c])), cd = new Map((p.colaboradores ?? []).map(c => [c.id, c]))
  for (const [id, c] of ca) {
    if (!cd.has(id)) r.push(`Sai: ${nomeColab(id)}`)
    else if (c.participacao != null && cd.get(id).participacao != null && Number(c.participacao) !== Number(cd.get(id).participacao)) {
      r.push(`${nomeColab(id)}: ${pct(c.participacao)} → ${pct(cd.get(id).participacao)}`)
    }
  }
  for (const [id, c] of cd) if (!ca.has(id)) r.push(`Entra: ${nomeColab(id)}${c.participacao != null ? ` (${pct(c.participacao)})` : ''}`)
  const texto = (rotulo, a, b) => (a ?? '') !== (b ?? '') && r.push(`${rotulo}: "${a ?? ''}" → "${b ?? ''}"`)
  texto('Descrição', l.descricao, p.descricao)
  texto('Causa', l.causa, p.causa)
  texto('Motivo', l.motivo_improdutivo, p.motivo_improdutivo)
  if (l.tipo === 'premio' && Number(l.valor_total) !== Number(p.valor_total)) r.push(`Valor do prêmio → ${Number(p.valor_total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`)
  return r
}

export const MOTIVOS_IMPRODUTIVO = [
  'Treinamento', 'Integração', 'Chuva', 'Aguardando material', 'Aguardando liberação',
  'Deslocamento entre obras', 'Manutenção de ferramenta', 'Outro',
]

// Busca todas as linhas, de 1000 em 1000 (limite da API). A consulta precisa ter ordem.
export async function todas(montar, passo = 1000) {
  let de = 0, tudo = []
  for (;;) {
    const { data, error } = await montar().range(de, de + passo - 1)
    if (error) throw error
    tudo = tudo.concat(data)
    if (data.length < passo) return tudo
    de += passo
  }
}

// Divisão padrão (D4/D4b): 60% entre os oficiais e 40% entre os ajudantes; um grupo só = partes iguais.
// colabs: [{ id, grupo }] → { id: participação }
export function divisaoPadrao(colabs) {
  if (!colabs.length) return {}
  const of = colabs.filter(c => c.grupo !== 'ajudante'), aj = colabs.filter(c => c.grupo === 'ajudante')
  const parte = c => (!of.length || !aj.length) ? 100 / colabs.length : c.grupo === 'ajudante' ? 40 / aj.length : 60 / of.length
  const r = Object.fromEntries(colabs.map(c => [c.id, Math.round(parte(c) * 100) / 100]))
  const soma = Object.values(r).reduce((s, v) => s + v, 0)
  r[colabs[0].id] = Math.round((r[colabs[0].id] + 100 - soma) * 100) / 100
  return r
}

// Expediente (horário de Brasília, como o banco): seg–qui 07:00–17:00, sex 07:00–16:00,
// almoço 12:00–13:12 → 8,8 h de seg a qui e 7,8 h na sexta
export const EXPEDIENTE = 'seg–qui 7:00–17:00, sex 7:00–16:00, almoço 12:00–13:12'
const ALMOCO = [12 * 60, 13 * 60 + 12]
const trechosDoDia = d => {
  const ds = d.getDay()
  if (ds === 0 || ds === 6) return []
  return [[7 * 60, 12 * 60], [13 * 60 + 12, (ds === 5 ? 16 : 17) * 60]]
}
// soma, dia a dia, o tempo de [a, b] que cai nos trechos (minutos do dia) de cada dia
function sobreposicao(a, b, trechos) {
  let ms = 0
  const d = new Date(a); d.setHours(0, 0, 0, 0)
  for (; d < b; d.setDate(d.getDate() + 1)) {
    for (const [m1, m2] of trechos(d)) {
      const t1 = new Date(d); t1.setMinutes(m1)
      const t2 = new Date(d); t2.setMinutes(m2)
      ms += Math.max(0, Math.min(b, t2) - Math.max(a, t1))
    }
  }
  return ms
}
const arred = ms => Math.round(ms / 36e5 * 100) / 100

// Horas entre dois instantes, descontando o almoço, como o banco calcula
export function horasUteis(ini, fim) {
  if (!ini || !fim) return null
  const a = new Date(ini), b = new Date(fim)
  if (!(b > a)) return 0
  return arred((b - a) - sobreposicao(a, b, () => [ALMOCO]))
}
// Parte das horas fora do expediente (antes das 7:00, depois das 17:00/16:00, fim de semana)
export function horasFora(ini, fim) {
  const h = horasUteis(ini, fim)
  if (h == null) return null
  return Math.max(0, Math.round((h - arred(sobreposicao(new Date(ini), new Date(fim), trechosDoDia))) * 100) / 100)
}

// Date → valor de <input type="datetime-local">
export function paraInput(d = new Date()) {
  const x = new Date(d)
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset())
  return x.toISOString().slice(0, 16)
}
export const doInput = v => (v ? new Date(v).toISOString() : null)

export const dataHora = iso => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
export const hora = iso => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''
export const dia = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) : ''

export function duracao(ini, fim = new Date()) {
  const min = Math.max(0, Math.round((new Date(fim) - new Date(ini)) / 60000))
  const h = Math.floor(min / 60), m = min % 60
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`
}

// "Torre A · 1501, 1502, 1503" — agrupa os locais por prefixo
export function resumoLocais(itens) {
  const grupos = new Map()
  for (const i of itens) {
    const partes = (i.local || '').split(' · ')
    const nome = partes.pop()
    const pref = partes.join(' · ')
    if (!grupos.has(pref)) grupos.set(pref, [])
    grupos.get(pref).push(nome + (i.percentual != null && i.percentual !== 100 ? ` (${i.percentual}%)` : ''))
  }
  return [...grupos].map(([p, n]) => (p ? `${p} · ` : '') + n.join(', ')).join(' | ')
}

export function resumoTarefas(itens) {
  return [...new Set(itens.map(i => i.tarefa))].join(' + ')
}

// Competência 16–15: o dia 16/11 a 15/12 é a competência de dezembro (01/12)
export function competenciaDe(d = new Date()) {
  const x = new Date(d)
  const ref = new Date(x.getFullYear(), x.getMonth() + (x.getDate() >= 16 ? 1 : 0), 1)
  return `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}-01`
}
export const nomeCompetencia = ref => {
  const [a, m] = ref.split('-')
  return new Date(+a, +m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
}

// Mensagem do erro de sobreposição com o nome do colaborador
export function erroLancamento(e, colaboradores = []) {
  const m = `${e?.message || e} ${e?.details || ''}`
  if (/sem_sobreposicao|conflicting key value/i.test(m)) {
    const id = +(/\(colaborador_id, periodo\)=\((\d+)/.exec(m)?.[1])
    const c = colaboradores.find(x => x.id === id)
    return `${c ? c.nome : 'Um colaborador'} já tem uma tarefa aberta ou outra tarefa nesse horário. Conclua a outra primeiro ou ajuste o horário.`
  }
  return null
}

export const carregarDetalhe = montar => todas(() => montar(supabase.from('lancamentos_detalhe').select('*')))

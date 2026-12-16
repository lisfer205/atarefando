import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { brl } from '../lib/util'
import { STATUS, dataHora, hora } from '../lib/lancamento'
import { Janela } from './ui'

const pct = v => `${Number(v).toLocaleString('pt-BR')}%`
const curto = n => (n ?? '').split(' ').slice(0, 2).join(' ')
const mudou = (a, d, k) => JSON.stringify(a?.[k] ?? null) !== JSON.stringify(d?.[k] ?? null)

// Uma linha do histórico → frases ("Concluiu", "501: 50% → 70%"…). Vazio = mudança só de cálculo.
function frases(h) {
  const { antes: a, depois: d, acao } = h
  const r = []
  if (h.tabela === 'lancamentos') {
    if (acao === 'insert') return [d.status === 'em_execucao' ? 'Iniciou o lançamento' : 'Lançou']
    if (mudou(a, d, 'inicio') || mudou(a, d, 'termino')) {
      r.push(a.termino && d.termino
        ? `Horário: ${dataHora(a.inicio)}–${hora(a.termino)} → ${dataHora(d.inicio)}–${hora(d.termino)}`
        : `Término: ${dataHora(d.termino)}`)
    }
    if (a.status !== d.status) {
      if (d.status === 'concluido') r.push('Concluiu')
      else if (d.status === 'aprovado') r.push('Aprovou (aprovação final do gestor)')
      else if (d.status === 'cancelado') r.push(`Cancelou: ${d.justificativa ?? ''}`)
      else if (d.status === 'recusado') r.push(`Recusou: ${d.justificativa ?? ''}`)
      else r.push(`Situação: ${STATUS[d.status] ?? d.status}`)
    } else if (a.etapa !== d.etapa) {
      if (d.etapa === 'gestor' && d.aprovado_lider_por) r.push('Aprovou como líder (subiu para o gestor)')
      else if (d.etapa === 'devolvido') r.push(`Devolveu para correção: ${d.devolucao ?? ''}`)
      else if (a.etapa === 'devolvido') r.push(`Reenviou para aprovação (${d.etapa === 'lider' ? 'líder' : 'gestor'})`)
    }
    for (const [k, rot] of [['descricao', 'Descrição'], ['causa', 'Causa'], ['motivo_improdutivo', 'Motivo']]) {
      if (mudou(a, d, k)) r.push(`${rot}: "${a[k] ?? ''}" → "${d[k] ?? ''}"`)
    }
    if ('valor_total' in d && mudou(a, d, 'valor_total') && a.valor_total != null && d.valor_total != null && a.status === d.status) {
      r.push(`Valor: ${brl(Number(a.valor_total))} → ${brl(Number(d.valor_total))}`)
    }
    return r
  }
  if (h.tabela === 'lancamento_itens') {
    const nome = h.local_nome ?? 'local'
    if (acao === 'insert') return [`Entrou ${nome}${d.percentual != null ? ` (${pct(d.percentual)})` : ''}`]
    if (acao === 'delete') return [`Saiu ${nome}`]
    if (mudou(a, d, 'percentual')) r.push(`${nome}: ${pct(a.percentual)} → ${pct(d.percentual)}`)
    return r
  }
  // lancamento_colaboradores
  const nome = curto(h.colaborador_nome) || 'colaborador'
  if (acao === 'insert') return [`Entrou ${nome}${d.participacao != null ? ` (${pct(d.participacao)})` : ''}`]
  if (acao === 'delete') return [`Saiu ${nome}`]
  if (mudou(a, d, 'participacao') && a.participacao != null && d.participacao != null) r.push(`${nome}: ${pct(a.participacao)} → ${pct(d.participacao)}`)
  return r
}

// Junta as linhas de uma mesma gravação (mesmo instante e pessoa). Na criação, só "Lançou".
function agrupar(linhas) {
  const grupos = []
  for (const h of linhas) {
    let g = grupos.at(-1)
    if (!g || g.em !== h.em || g.usuario !== h.usuario) grupos.push(g = { em: h.em, usuario: h.usuario, frases: [], criacao: false })
    if (h.tabela === 'lancamentos' && h.acao === 'insert') g.criacao = true
    g.frases.push(...frases(h))
  }
  return grupos
    .map(g => g.criacao ? { ...g, frases: g.frases.filter(f => f === 'Lançou' || f === 'Iniciou o lançamento') } : g)
    .filter(g => g.frases.length)
}

export function JanelaAlteracoes({ id, aoFechar }) {
  const [grupos, setGrupos] = useState(null)
  const [erro, setErro] = useState('')
  useEffect(() => {
    supabase.rpc('alteracoes_lancamento', { p_id: id })
      .then(({ data, error }) => error ? setErro(msgErro(error)) : setGrupos(agrupar(data ?? [])))
  }, [id])
  return (
    <Janela titulo={`Registro de alterações · #${id}`} aoFechar={aoFechar} largura={520}>
      {erro && <p className="erro">{erro}</p>}
      {!grupos && !erro && <p>Carregando…</p>}
      {grupos && !grupos.length && <p className="sutil">Nada registrado ainda.</p>}
      {grupos && (
        <ol className="registro">
          {grupos.map((g, k) => (
            <li key={k}>
              <small className="sutil">{dataHora(g.em)} · {curto(g.usuario) || 'sistema'}</small>
              <ul>{g.frases.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </li>
          ))}
        </ol>
      )}
    </Janela>
  )
}

// Botão "Alterações" que abre a janela
export function BotaoAlteracoes({ id }) {
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <button type="button" className="secundario" onClick={() => setAberto(true)} title="Quem mudou o quê neste lançamento">
        <History size={15} /> Alterações
      </button>
      {aberto && <JanelaAlteracoes id={id} aoFechar={() => setAberto(false)} />}
    </>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, num, baixarCSV } from '../lib/util'
import { TIPOS, situacao as situacaoDe, todas, competenciaDe, nomeCompetencia, resumoLocais, resumoTarefas } from '../lib/lancamento'

const SITUACOES = {
  aprovados: { nome: 'Só aprovados (o que conta)', status: ['aprovado', 'fechado'] },
  validos: { nome: 'Aprovados e em aprovação', status: ['concluido', 'aprovado', 'fechado'] },
  todos: { nome: 'Todos (inclusive cancelados)', status: null },
}

// últimas competências (16 a 15)
function competencias() {
  const r = [], hoje = new Date()
  for (let i = -1; i < 8; i++) r.push(competenciaDe(new Date(hoje.getFullYear(), hoje.getMonth() - i, 20)))
  return [...new Set(r)].sort().reverse()
}

export default function Relatorio() {
  const { pode } = useAuth()
  const [obras, setObras] = useState([])
  const [ref, setRef] = useState(competenciaDe())
  const [obra, setObra] = useState('')
  const [situacao, setSituacao] = useState('aprovados')
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    supabase.from('obras').select('id,nome,sigla').order('nome').then(({ data }) => setObras(data ?? []))
  }, [])

  useEffect(() => {
    setLista(null); setErro('')
    const st = SITUACOES[situacao].status
    todas(() => {
      let q = supabase.from('lancamentos_detalhe').select('*').eq('competencia', ref)
      if (obra) q = q.eq('obra_id', obra)
      if (st) q = q.in('status', st)
      return q.order('inicio').order('id')
    }).then(setLista).catch(e => setErro(msgErro(e)))
  }, [ref, obra, situacao])

  // uma linha por lançamento × colaborador
  const linhas = useMemo(() => (lista ?? []).flatMap(l => l.colaboradores.map(c => ({ l, c }))), [lista])

  const resumo = useMemo(() => {
    const m = new Map()
    for (const { l, c } of linhas) {
      if (!m.has(c.id)) m.set(c.id, { ...c, horas: 0, improdutivo: 0, tarefa: 0, retrabalho: 0, adicional: 0, premio: 0, total: 0, n: 0 })
      const r = m.get(c.id)
      const v = Number(c.valor ?? 0)
      r.n++
      r.horas += Number(l.horas ?? 0)
      if (l.tipo === 'improdutivo') r.improdutivo += Number(l.horas ?? 0)
      else r[l.tipo] += v
      r.total += v
    }
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome))
  }, [linhas])

  const soma = k => resumo.reduce((s, r) => s + r[k], 0)

  function exportarDetalhe() {
    baixarCSV(`atarefando_lancamentos_${ref.slice(0, 7)}.csv`,
      ['Competência', 'Obra', 'Data', 'Início', 'Término', 'Horas', 'Tipo', 'Status', 'Serviço', 'Código', 'Disciplina', 'Locais',
        'Colaborador', 'Matrícula', 'Função', 'Participação %', 'Valor do colaborador', 'Valor do lançamento',
        'Descrição / causa / motivo', 'Lançado por', 'Lançamento'],
      linhas.map(({ l, c }) => [
        ref.slice(0, 7), l.obra_nome, new Date(l.inicio).toLocaleDateString('pt-BR'),
        new Date(l.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        l.termino ? new Date(l.termino).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '',
        Number(l.horas ?? 0), TIPOS[l.tipo], situacaoDe(l).texto, resumoTarefas(l.itens),
        [...new Set(l.itens.map(i => i.codigo).filter(Boolean))].join(' + '),
        [...new Set(l.itens.map(i => i.disciplina).filter(Boolean))].join(' + '),
        resumoLocais(l.itens), c.nome, c.matricula, c.funcao,
        c.participacao != null ? Number(c.participacao) : null, Number(c.valor ?? 0), Number(l.valor_total ?? 0),
        [l.descricao, l.causa, l.motivo_improdutivo].filter(Boolean).join(' · '), l.lancado_por_nome, l.id,
      ]))
  }

  function exportarResumo() {
    baixarCSV(`atarefando_resumo_${ref.slice(0, 7)}.csv`,
      ['Colaborador', 'Matrícula', 'Função', 'Lançamentos', 'Horas', 'Horas improdutivas', 'Tarefas', 'Retrabalho', 'Adicional', 'Prêmio', 'Total'],
      resumo.map(r => [r.nome, r.matricula, r.funcao, r.n, round(r.horas), round(r.improdutivo), round(r.tarefa), round(r.retrabalho), round(r.adicional), round(r.premio), round(r.total)]))
  }

  return (
    <>
      <h2>Relatório</h2>
      {!pode('ver_valores') && <p className="aviso pequeno">Seu perfil não vê valores em R$: as colunas de dinheiro aparecem zeradas.</p>}
      <div className="linha">
        <label>Competência (16 a 15)
          <select value={ref} onChange={e => setRef(e.target.value)}>
            {competencias().map(c => <option key={c} value={c}>{nomeCompetencia(c)}</option>)}
          </select>
        </label>
        <label>Obra
          <select value={obra} onChange={e => setObra(e.target.value)}>
            <option value="">Todas</option>
            {obras.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        </label>
        <label>Situação
          <select value={situacao} onChange={e => setSituacao(e.target.value)}>
            {Object.entries(SITUACOES).map(([k, v]) => <option key={k} value={k}>{v.nome}</option>)}
          </select>
        </label>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {!lista ? <p>Carregando…</p> : (
        <>
          <div className="acoes" style={{ marginBottom: '.75rem' }}>
            <button onClick={exportarResumo} disabled={!resumo.length}>Exportar resumo (Excel)</button>
            <button className="secundario" onClick={exportarDetalhe} disabled={!linhas.length}>Exportar lançamentos (Excel)</button>
          </div>
          <p className="sutil pequeno">{lista.length} lançamento(s) · {resumo.length} colaborador(es)</p>
          <div className="tabela-rolavel">
            <table>
              <thead>
                <tr>
                  <th>Colaborador</th><th>Função</th><th className="num">Horas</th><th className="num">Improd. (h)</th>
                  <th className="num">Tarefas</th><th className="num">Retrabalho</th><th className="num">Adicional</th>
                  <th className="num">Prêmio</th><th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {resumo.map(r => (
                  <tr key={r.id}>
                    <td>{r.nome} <span className="sutil pequeno">{r.matricula}</span></td>
                    <td className="sutil">{r.funcao}</td>
                    <td className="num">{num(r.horas)}</td>
                    <td className="num">{r.improdutivo ? num(r.improdutivo) : ''}</td>
                    <td className="num">{brl(r.tarefa)}</td>
                    <td className="num">{r.retrabalho ? brl(r.retrabalho) : ''}</td>
                    <td className="num">{r.adicional ? brl(r.adicional) : ''}</td>
                    <td className="num">{r.premio ? brl(r.premio) : ''}</td>
                    <td className="num"><b>{brl(r.total)}</b></td>
                  </tr>
                ))}
                {resumo.length > 0 && (
                  <tr className="total">
                    <td colSpan="2">Total</td>
                    <td className="num">{num(soma('horas'))}</td>
                    <td className="num">{num(soma('improdutivo'))}</td>
                    <td className="num">{brl(soma('tarefa'))}</td>
                    <td className="num">{brl(soma('retrabalho'))}</td>
                    <td className="num">{brl(soma('adicional'))}</td>
                    <td className="num">{brl(soma('premio'))}</td>
                    <td className="num"><b>{brl(soma('total'))}</b></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="sutil pequeno">Valores sem salário base, HE e DSR: o fechamento da folha (com o ponto do LG) é a Fase 2.</p>
        </>
      )}
    </>
  )
}

const round = v => Math.round(v * 100) / 100

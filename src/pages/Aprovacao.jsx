import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { brl, num } from '../lib/util'
import { Pencil } from 'lucide-react'
import { TIPOS, todas, dia, hora, resumoLocais, resumoTarefas } from '../lib/lancamento'
import { NovoLancamento, useDadosObra } from './Lancar'

// Alertas que pedem um olhar antes de aprovar (seção 7 da especificação)
function alertas(l) {
  const a = []
  const registrado = new Date(l.concluido_em ?? l.lancado_em)
  if (registrado - new Date(l.termino) > 48 * 36e5) a.push('lançado mais de 48 h depois')
  if (Number(l.horas) > 10) a.push(`${num(Number(l.horas))} h num lançamento só`)
  if (Number(l.horas_fora) > 0) a.push(`${num(Number(l.horas_fora))} h fora do expediente`)
  if (l.tipo === 'retrabalho') a.push('retrabalho (não orçado)')
  if (l.tipo === 'adicional') a.push('adicional (fora da tabela)')
  return a
}

export default function Aprovacao() {
  const [obras, setObras] = useState([])
  const [obra, setObra] = useState('')
  const [lista, setLista] = useState(null)
  const [abertos, setAbertos] = useState(0)
  const [sel, setSel] = useState(new Set())
  const [erro, setErro] = useState('')
  const [ok, setOk] = useState('')
  const [editando, setEditando] = useState(null)   // id do lançamento aberto no editor

  useEffect(() => {
    supabase.from('obras').select('id,nome,sigla').order('nome').then(({ data }) => setObras(data ?? []))
  }, [])

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const filtro = q => (obra ? q.eq('obra_id', obra) : q)
      const [l, a] = await Promise.all([
        todas(() => filtro(supabase.from('lancamentos_detalhe').select('*').eq('status', 'concluido')).order('inicio').order('id')),
        filtro(supabase.from('lancamentos').select('id', { count: 'exact', head: true }).eq('status', 'em_execucao')),
      ])
      setLista(l); setAbertos(a.count ?? 0); setSel(new Set())
    } catch (e) { setErro(msgErro(e)) }
  }, [obra])
  useEffect(() => { carregar() }, [carregar])

  const total = useMemo(() => (lista ?? []).filter(l => sel.has(l.id)).reduce((s, l) => s + Number(l.valor_total ?? 0), 0), [lista, sel])

  function alternar(id) {
    setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  }

  async function aprovar() {
    setErro(''); setOk('')
    const ids = [...sel]
    if (!ids.length) return
    if (!confirm(`Aprovar ${ids.length} lançamento(s), ${brl(total)}?`)) return
    const { error } = await supabase.from('lancamentos').update({ status: 'aprovado' }).in('id', ids)
    if (error) return setErro(msgErro(error))
    setOk(`${ids.length} lançamento(s) aprovado(s).`)
    carregar()
  }

  async function recusar(l) {
    const motivo = prompt('Motivo da recusa (o líder vai ver):')
    if (!motivo?.trim()) return
    const { error } = await supabase.from('lancamentos').update({ status: 'recusado', justificativa: motivo.trim() }).eq('id', l.id)
    if (error) return setErro(msgErro(error))
    carregar()
  }

  return (
    <>
      <h2>Aprovação</h2>
      <div className="linha">
        <label>Obra
          <select value={obra} onChange={e => setObra(e.target.value)}>
            <option value="">Todas</option>
            {obras.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        </label>
        <p className="sutil pequeno">{abertos} tarefa(s) ainda em execução.</p>
      </div>
      {erro && <p className="erro">{erro}</p>}
      {ok && <p className="ok">{ok}</p>}
      {!lista ? <p>Carregando…</p> : !lista.length ? <p className="cartao">Nada aguardando aprovação.</p> : (
        <>
          <div className="barra-aprovar">
            <label className="check">
              <input type="checkbox" checked={sel.size === lista.length}
                onChange={e => setSel(e.target.checked ? new Set(lista.map(l => l.id)) : new Set())} />
              Todos ({lista.length})
            </label>
            <button onClick={aprovar} disabled={!sel.size}>Aprovar {sel.size || ''} {sel.size ? `· ${brl(total)}` : ''}</button>
          </div>
          {lista.map(l => {
            const al = alertas(l)
            if (editando === l.id) {
              return (
                <div key={l.id} className="cartao editar-aprovacao">
                  <div className="lanc-topo">
                    <span className={`etiqueta ${l.tipo}`}>{TIPOS[l.tipo]}</span>
                    <span className="sutil pequeno">Editando #{l.id} · {l.obra_sigla || l.obra_nome} · lançado por {l.lancado_por_nome}</span>
                  </div>
                  <EditarLancamento l={l} fechar={() => setEditando(null)}
                    aoSalvar={() => { setEditando(null); setOk(`Lançamento #${l.id} alterado.`); carregar() }} />
                </div>
              )
            }
            return (
              <div key={l.id} className={`cartao lanc aprovar tipo-${l.tipo} ${sel.has(l.id) ? 'marcado' : ''}`}>
                <label className="check marcar"><input type="checkbox" checked={sel.has(l.id)} onChange={() => alternar(l.id)} /></label>
                <div className="corpo">
                  <div className="lanc-topo">
                    <span className={`etiqueta ${l.tipo}`}>{TIPOS[l.tipo]}</span>
                    <span className="sutil pequeno">{l.obra_sigla || l.obra_nome} · #{l.id}</span>
                    <b className="valor">{brl(Number(l.valor_total ?? 0))}</b>
                  </div>
                  <h3>{l.itens.length ? resumoTarefas(l.itens) : l.tipo === 'improdutivo' ? l.motivo_improdutivo : l.descricao}</h3>
                  {l.itens.length > 0 && <p className="locais">{resumoLocais(l.itens)}</p>}
                  {l.causa && <p className="pequeno">Causa: {l.causa}</p>}
                  {l.itens.length > 0 && l.descricao && <p className="pequeno">{l.descricao}</p>}
                  <div className="horario">
                    <span><small>Início</small>{dia(l.inicio)} {hora(l.inicio)}</span>
                    <span><small>Término</small>{dia(l.termino)} {hora(l.termino)}</span>
                    <span><small>Total</small><b>{num(Number(l.horas ?? 0))} h</b>
                      {Number(l.horas_fora) > 0 && <em className="aviso-fora"> ({num(Number(l.horas_fora))} h fora do expediente)</em>}</span>
                  </div>
                  <p className="pequeno sutil">Lançado por {l.lancado_por_nome}</p>
                  <table className="colabs-tab">
                    <tbody>
                      {l.colaboradores.map(c => (
                        <tr key={c.id}>
                          <td>{c.nome}</td>
                          <td className="sutil">{c.funcao}</td>
                          <td className="num">{c.participacao != null ? `${num(Number(c.participacao))}%` : ''}</td>
                          <td className="num">{brl(Number(c.valor ?? 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {al.length > 0 && <p className="aviso pequeno">⚠ {al.join(' · ')}</p>}
                  <div className="acoes">
                    <button className="secundario" onClick={() => { setOk(''); setEditando(l.id) }}><Pencil size={15} /> Editar</button>
                    <button className="secundario perigo" onClick={() => recusar(l)}>Recusar</button>
                  </div>
                </div>
              </div>
            )
          })}
        </>
      )}
    </>
  )
}

// Editor dentro da Aprovação: o mesmo formulário do Lançar, já preenchido
function EditarLancamento({ l, fechar, aoSalvar }) {
  const dados = useDadosObra(l.obra_id)
  if (!dados.pronto) return <p>Carregando…</p>
  if (dados.erro) return <p className="erro">{dados.erro}</p>
  const faltam = l.colaboradores.filter(c => !dados.colaboradores.some(x => x.id === c.id))
  return (
    <>
      {faltam.length > 0 && <p className="aviso pequeno">⚠ {faltam.map(c => c.nome).join(', ')} não está(ão) mais disponível(is) para lançar (inativo ou sem função) e sai(em) se você salvar.</p>}
      <NovoLancamento obraId={l.obra_id} dados={dados} editar={l} aoSalvar={aoSalvar} aoCancelar={fechar} />
    </>
  )
}

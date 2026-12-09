import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, num, NIVEIS } from '../lib/util'
import {
  TIPOS, STATUS, MOTIVOS_IMPRODUTIVO, todas, divisaoPadrao, horasUteis, horasFora, paraInput, doInput,
  dataHora, hora, dia, duracao, resumoLocais, resumoTarefas, erroLancamento,
} from '../lib/lancamento'
import GradeLocais from '../components/GradeLocais'
import LancarLote from './LancarLote'

const CHAVE_OBRA = 'atarefando-obra'

export default function Lancar() {
  const [obras, setObras] = useState(null)
  const [obraId, setObraId] = useState(() => Number(localStorage.getItem(CHAVE_OBRA)) || null)
  const [aba, setAba] = useState('andamento')
  const { pode } = useAuth()

  useEffect(() => {
    supabase.from('obras').select('id,nome,sigla').eq('ativa', true).order('nome')
      .then(({ data }) => setObras(data ?? []))
  }, [])

  useEffect(() => {
    if (obras?.length && !obras.some(o => o.id === obraId)) setObraId(obras[0].id)
  }, [obras, obraId])
  useEffect(() => { if (obraId) localStorage.setItem(CHAVE_OBRA, obraId) }, [obraId])

  const dados = useDadosObra(obraId)

  if (!obras) return <p>Carregando…</p>
  if (!obras.length) return <p className="cartao">Você ainda não está ligado a nenhuma obra. Peça ao gestor para liberar.</p>
  const obra = obras.find(o => o.id === obraId)

  return (
    <div className="lancar">
      {obras.length > 1 && (
        <div className="chips escolha-obra">
          {obras.map(o => (
            <button key={o.id} className={`chip ${o.id === obraId ? 'ligado' : ''}`} onClick={() => setObraId(o.id)}>
              {o.sigla || o.nome}
            </button>
          ))}
        </div>
      )}
      <h2>{obra?.nome}</h2>
      <nav className="abas">
        <a href="#" className={aba === 'andamento' ? 'active' : ''} onClick={e => { e.preventDefault(); setAba('andamento') }}>
          Em andamento {dados.abertos?.length ? <span className="contador">{dados.abertos.length}</span> : null}
        </a>
        <a href="#" className={aba === 'novo' ? 'active' : ''} onClick={e => { e.preventDefault(); setAba('novo') }}>+ Novo</a>
        {pode('lancar_retroativo') && (
          <a href="#" className={aba === 'lote' ? 'active' : ''} onClick={e => { e.preventDefault(); setAba('lote') }} title="Passar várias tarefas de uma vez (ex.: anotadas no papel)">Lote</a>
        )}
        <a href="#" className={aba === 'recentes' ? 'active' : ''} onClick={e => { e.preventDefault(); setAba('recentes') }}>Recentes</a>
      </nav>
      {!dados.pronto ? <p>Carregando…</p> : dados.erro ? <p className="erro">{dados.erro}</p> : (
        <>
          {aba === 'andamento' && <EmAndamento dados={dados} aoNovo={() => setAba('novo')} />}
          {aba === 'novo' && <NovoLancamento key={obraId} obraId={obraId} dados={dados}
            aoSalvar={emExecucao => { dados.recarregar(); setAba(emExecucao ? 'andamento' : 'recentes') }} />}
          {aba === 'lote' && <LancarLote key={obraId} obra={obra} dados={dados} aoSalvar={() => dados.recarregar()} />}
          {aba === 'recentes' && <Recentes dados={dados} />}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tudo o que a tela precisa da obra
// ---------------------------------------------------------------------------
export function useDadosObra(obraId) {
  const [base, setBase] = useState(null)
  const [lanc, setLanc] = useState({ abertos: null, recentes: null })
  const [erro, setErro] = useState('')

  useEffect(() => {
    if (!obraId) return
    setBase(null); setErro('')
    Promise.all([
      todas(() => supabase.from('tarefas_com_preco').select('*').eq('obra_id', obraId).eq('ativa', true).order('descricao').order('id')),
      todas(() => supabase.from('locais_completos').select('*').eq('obra_id', obraId).eq('ativo', true).order('id')),
      todas(() => supabase.from('colaboradores').select('id,nome,matricula,funcao_id').eq('ativo', true).order('nome').order('id')),
      supabase.from('funcoes').select('*').then(r => r.data ?? []),
      supabase.from('valor_hora_funcao').select('*').eq('obra_id', obraId).then(r => r.data ?? []),
    ]).then(([tarefas, locais, colaboradores, funcoes, valores]) => {
      const fn = new Map(funcoes.map(f => [f.id, f]))
      const vh = new Map(valores.map(v => [v.funcao_id, Number(v.valor_hora)]))
      const colabs = colaboradores
        .map(c => ({ ...c, funcao: fn.get(c.funcao_id), grupo: fn.get(c.funcao_id)?.grupo_divisao ?? 'oficial', valorHora: vh.get(c.funcao_id) }))
        .filter(c => c.funcao && c.funcao.categoria !== 'nao_producao')   // sem função operacional = pendente
      setBase({ tarefas, locais, colaboradores: colabs })
    }).catch(e => setErro(msgErro(e)))
  }, [obraId])

  const recarregar = useCallback(async () => {
    if (!obraId) return
    const [a, r] = await Promise.all([
      supabase.from('lancamentos_detalhe').select('*').eq('obra_id', obraId).eq('status', 'em_execucao').order('inicio'),
      supabase.from('lancamentos_detalhe').select('*').eq('obra_id', obraId).neq('status', 'em_execucao')
        .order('inicio', { ascending: false }).limit(80),
    ])
    if (a.error || r.error) return setErro(msgErro(a.error || r.error))
    setLanc({ abertos: a.data, recentes: r.data })
  }, [obraId])
  useEffect(() => { setLanc({ abertos: null, recentes: null }); recarregar() }, [recarregar])

  return { ...base, ...lanc, erro, recarregar, pronto: Boolean(base && lanc.abertos) || Boolean(erro) }
}

// relógio que avança a cada 30 s (para o tempo decorrido)
function useAgora() {
  const [agora, setAgora] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 30000); return () => clearInterval(t) }, [])
  return agora
}

// ---------------------------------------------------------------------------
// Em andamento
// ---------------------------------------------------------------------------
function EmAndamento({ dados, aoNovo }) {
  useAgora()
  const { usuario, pode } = useAuth()
  const mexe = l => l.lancado_por === usuario.id || pode('andamento_outros')
  const [concluindo, setConcluindo] = useState(null)
  if (!dados.abertos.length) {
    return (
      <div className="cartao vazio">
        <p>Nenhuma tarefa em execução nesta obra.</p>
        <button onClick={aoNovo}>+ Iniciar tarefa</button>
      </div>
    )
  }
  return dados.abertos.map(l => (
    <div key={l.id} className={`cartao lanc tipo-${l.tipo}`}>
      <CabecalhoLanc l={l} />
      <p className="tempo">Desde {dia(l.inicio)} às {hora(l.inicio)} · <b>{duracao(l.inicio)}</b></p>
      {concluindo === l.id
        ? <Concluir l={l} dados={dados} fechar={() => setConcluindo(null)} />
        : mexe(l) && (
          <div className="acoes">
            <button onClick={() => setConcluindo(l.id)}>Concluir</button>
            <BotaoCancelar l={l} dados={dados} />
          </div>
        )}
    </div>
  ))
}

function CabecalhoLanc({ l, mostrarValor }) {
  const titulo = l.itens.length ? resumoTarefas(l.itens)
    : l.tipo === 'improdutivo' ? l.motivo_improdutivo : (l.descricao || TIPOS[l.tipo])
  return (
    <>
      <div className="lanc-topo">
        <span className={`etiqueta ${l.tipo}`}>{TIPOS[l.tipo]}</span>
        {mostrarValor && l.valor_total != null && <b className="valor">{brl(Number(l.valor_total))}</b>}
      </div>
      <h3>{titulo}</h3>
      {l.itens.length > 0 && <p className="locais">{resumoLocais(l.itens)}</p>}
      {l.tipo === 'retrabalho' && <p className="pequeno">Causa: {l.causa}</p>}
      {l.tipo === 'improdutivo' && l.descricao && <p className="pequeno">{l.descricao}</p>}
      <p className="quem-fez">
        {l.colaboradores.map(c => (
          <span key={c.id}>
            {c.nome?.split(' ').slice(0, 2).join(' ')}
            {c.participacao != null && l.colaboradores.length > 1 && <small> {num(Number(c.participacao), 0)}%</small>}
            {mostrarValor && c.valor != null && l.colaboradores.length > 1 && <small> · {brl(Number(c.valor))}</small>}
          </span>
        ))}
      </p>
    </>
  )
}

function Concluir({ l, dados, fechar }) {
  const [termino, setTermino] = useState(paraInput())
  const [pcts, setPcts] = useState(() => Object.fromEntries(l.itens.map(i => [i.id, i.percentual])))
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const tarefa = l.tipo === 'tarefa'
  // com locais de torres diferentes, mostra o caminho todo (senão "5º Pavimento" aparece duas vezes)
  const variasTorres = new Set(l.itens.map(i => i.local.split(' · ')[0])).size > 1
  const rotulo = i => variasTorres ? i.local : i.local.split(' · ').pop()

  async function confirmar() {
    setErro('')
    if (new Date(termino) <= new Date(l.inicio)) return setErro('O término precisa ser depois do início.')
    if (tarefa && l.itens.every(i => !Number(pcts[i.id]))) return setErro('Todos os locais estão com 0%. Para desistir da tarefa, use Cancelar.')
    setSalvando(true)
    const { error } = await supabase.rpc('concluir_lancamento', {
      p_id: l.id, p_termino: doInput(termino),
      p_itens: tarefa ? l.itens.map(i => ({ id: i.id, percentual: Number(pcts[i.id]) || 0 })) : [],
    })
    setSalvando(false)
    if (error) return setErro(erroLancamento(error, dados.colaboradores) || msgErro(error))
    fechar(); dados.recarregar()
  }

  return (
    <div className="painel">
      <label>Término<input type="datetime-local" value={termino} onChange={e => setTermino(e.target.value)} max={paraInput()} /></label>
      <p className="pequeno sutil">
        {num(horasUteis(l.inicio, doInput(termino)) ?? 0)} h (sem o almoço)
        {horasFora(l.inicio, doInput(termino)) > 0 && <b className="aviso-fora"> · {num(horasFora(l.inicio, doInput(termino)))} h fora do expediente</b>}
      </p>
      {tarefa && (
        <>
          <p className="pequeno">Quanto foi feito em cada local? (0 = não fez, o local fica livre)</p>
          <div className="itens-pct">
            {l.itens.map(i => (
              <label key={i.id} className="item-pct">
                <span>{rotulo(i)}</span>
                <select value={pcts[i.id]} onChange={e => setPcts({ ...pcts, [i.id]: e.target.value })}>
                  {[...new Set([0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, i.percentual])].sort((a, b) => a - b)
                    .filter(p => p <= Math.max(100, i.percentual)).map(p => <option key={p} value={p}>{p}%</option>)}
                </select>
              </label>
            ))}
          </div>
          <p className="pequeno sutil">Se fez mais do que o reservado, o app confere se ainda cabe no item.</p>
        </>
      )}
      {erro && <p className="erro">{erro}</p>}
      <div className="acoes">
        <button onClick={confirmar} disabled={salvando}>{salvando ? 'Salvando…' : 'Confirmar conclusão'}</button>
        <button className="secundario" onClick={fechar}>Voltar</button>
      </div>
    </div>
  )
}

function BotaoCancelar({ l, dados }) {
  async function cancelar() {
    const motivo = prompt('Por que cancelar este lançamento? (obrigatório)')
    if (!motivo?.trim()) return
    const { error } = await supabase.from('lancamentos').update({ status: 'cancelado', justificativa: motivo.trim() }).eq('id', l.id)
    if (error) return alert(msgErro(error))
    dados.recarregar()
  }
  return <button className="secundario perigo" onClick={cancelar}>Cancelar</button>
}

// ---------------------------------------------------------------------------
// Recentes
// ---------------------------------------------------------------------------
function Recentes({ dados }) {
  const { usuario, pode } = useAuth()
  const [verCancelados, setVerCancelados] = useState(false)
  const lista = dados.recentes.filter(l => verCancelados || l.status !== 'cancelado')
  return (
    <>
      <label className="check"><input type="checkbox" checked={verCancelados} onChange={e => setVerCancelados(e.target.checked)} /> Mostrar cancelados</label>
      {!lista.length && <p className="sutil">Nada lançado ainda.</p>}
      {lista.map(l => (
        <div key={l.id} className={`cartao lanc tipo-${l.tipo} status-${l.status}`}>
          <CabecalhoLanc l={l} mostrarValor />
          <p className="tempo">
            {dia(l.inicio)} · {hora(l.inicio)}–{hora(l.termino)} · {num(Number(l.horas ?? 0))} h
            {Number(l.horas_fora) > 0 && <b className="aviso-fora"> ({num(Number(l.horas_fora))} h fora)</b>}
            <span className={`status ${l.status}`}>{STATUS[l.status]}</span>
          </p>
          {(l.status === 'recusado' || l.status === 'cancelado') && l.justificativa && (
            <p className={l.status === 'recusado' ? 'erro' : 'sutil pequeno'}>Motivo: {l.justificativa}</p>
          )}
          {l.status === 'concluido' && (l.lancado_por === usuario.id || pode('andamento_outros') || pode('aprovar')) && <div className="acoes"><BotaoCancelar l={l} dados={dados} /></div>}
        </div>
      ))}
    </>
  )
}

// ---------------------------------------------------------------------------
// Novo lançamento
// ---------------------------------------------------------------------------
// Formulário de lançamento. Com "editar" (um lançamento concluído de lancamentos_detalhe),
// vira o editor da Aprovação: tipo fixo, horário obrigatório, % por local e grava com editar_lancamento().
export function NovoLancamento({ obraId, dados, aoSalvar, editar, aoCancelar }) {
  const { pode, usuario } = useAuth()
  const ed = editar
  const servicosIniciais = useMemo(() => agruparServicos(dados.tarefas), [dados.tarefas])
  const [tipo, setTipo] = useState(() => ed?.tipo ?? Object.keys(TIPOS).find(t => pode(`lancar_${t}`)) ?? 'tarefa')
  const [colabs, setColabs] = useState(() => ed ? ed.colaboradores.map(c => c.id) : [])   // ids, na ordem escolhida
  const [partes, setPartes] = useState(() =>                                                // null = divisão padrão
    ed && (ed.tipo === 'tarefa' || ed.tipo === 'premio') ? Object.fromEntries(ed.colaboradores.map(c => [c.id, Number(c.participacao)])) : null)
  const [chaveServico, setChaveServico] = useState(() =>
    ed?.itens.length ? servicosIniciais.find(g => g.tarefas.some(t => t.id === ed.itens[0].tarefa_id))?.chave ?? null : null)
  const [locais, setLocais] = useState(() => new Set(ed ? ed.itens.map(i => i.local_id) : []))
  const [pct, setPct] = useState(100)
  const [pctLocal, setPctLocal] = useState(() => new Map(ed ? ed.itens.filter(i => i.percentual != null).map(i => [i.local_id, i.percentual]) : []))
  const [linhasExecucao, setLinhasExecucao] = useState([])
  const [quando, setQuando] = useState(ed ? 'informar' : 'agora')
  const [inicio, setInicio] = useState(() => { if (ed) return paraInput(ed.inicio); const d = new Date(); d.setHours(7, 0, 0, 0); return paraInput(d) })
  const [termino, setTermino] = useState(() => ed?.termino ? paraInput(ed.termino) : '')
  const [descricao, setDescricao] = useState(ed?.descricao ?? '')
  const [causa, setCausa] = useState(ed?.causa ?? '')
  const [motivo, setMotivo] = useState(ed?.motivo_improdutivo ?? '')
  const [valorPremio, setValorPremio] = useState(() => ed?.tipo === 'premio' && ed.valor_total != null ? String(ed.valor_total) : '')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const temItem = tipo === 'tarefa' || tipo === 'retrabalho'
  const comDivisao = tipo === 'tarefa' || tipo === 'premio'
  const servicos = servicosIniciais
  const servico = servicos.find(s => s.chave === chaveServico)
  const porId = useMemo(() => new Map(dados.colaboradores.map(c => [c.id, c])), [dados.colaboradores])
  const escolhidos = colabs.map(id => porId.get(id)).filter(Boolean)
  const localPorId = useMemo(() => new Map(dados.locais.map(l => [l.id, l])), [dados.locais])

  // a tarefa (preço) que vale em cada local: a da torre do local ou, se não houver, a geral
  const tarefaDoLocal = useCallback(local => {
    if (!servico || !local) return null
    return servico.tarefas.find(t => t.torre_id != null && t.torre_id === local.torre_id)
      ?? servico.tarefas.find(t => t.torre_id == null) ?? null
  }, [servico])

  // o que já foi feito do serviço escolhido (em todas as torres)
  const idsTarefas = servico ? servico.tarefas.map(t => t.id).join(',') : ''
  const carregarExecucao = useCallback(async () => {
    if (!idsTarefas) return setLinhasExecucao([])
    const linhas = await todas(() => supabase.from('execucao_itens').select('tarefa_id,local_id,percentual,em_execucao')
      .eq('obra_id', obraId).in('tarefa_id', idsTarefas.split(',').map(Number)).order('tarefa_id').order('local_id'))
    setLinhasExecucao(linhas)
  }, [obraId, idsTarefas])
  useEffect(() => { carregarExecucao().catch(e => setErro(msgErro(e))) }, [carregarExecucao])
  // trocou o serviço: os locais escolhidos eram do outro
  function escolherServico(k) { setChaveServico(k); setLocais(new Set()); setPctLocal(new Map()) }
  // Map(local_id → execução da tarefa que vale naquele local). Editando, o que este lançamento
  // já tem não conta (senão os próprios locais apareceriam como ocupados).
  const execucao = useMemo(() => new Map(linhasExecucao
    .filter(l => tarefaDoLocal(localPorId.get(l.local_id))?.id === l.tarefa_id)
    .map(l => {
      const meu = ed?.itens.find(i => i.tarefa_id === l.tarefa_id && i.local_id === l.local_id)
      return [l.local_id, meu ? { ...l, percentual: l.percentual - (meu.percentual ?? 0) } : l]
    })), [linhasExecucao, tarefaDoLocal, localPorId, ed])

  const divisao = comDivisao ? (partes ?? divisaoPadrao(escolhidos)) : {}
  const somaDivisao = escolhidos.reduce((s, c) => s + (Number(divisao[c.id]) || 0), 0)

  const disponivel = id => tipo === 'tarefa' ? 100 - (execucao.get(id)?.percentual ?? 0) : 100
  const pctDo = id => Number(pctLocal.get(id) ?? pct) || 0
  const itens = [...locais].map(id => ({ local: localPorId.get(id), pedido: pctDo(id), pct: Math.min(pctDo(id), disponivel(id)) }))
    .map(i => ({ ...i, tarefa: tarefaDoLocal(i.local) }))
    .filter(i => i.local && i.tarefa)
  const cortados = itens.filter(i => i.pct < i.pedido)

  const ini = quando === 'agora' ? new Date().toISOString() : doInput(inicio)
  const fim = quando === 'agora' ? null : doInput(termino)
  const horas = horasUteis(ini, fim)
  const fora = horasFora(ini, fim)

  // prévia do valor
  let previa = null
  if (tipo === 'tarefa' && servico) {
    previa = itens.reduce((s, i) => s + Number(i.tarefa.preco_atual) * Number(i.local.peso) * i.pct / 100, 0)
  } else if ((tipo === 'adicional' || tipo === 'retrabalho') && horas != null) {
    previa = escolhidos.reduce((s, c) => s + (c.valorHora ?? 0) * horas, 0)
  } else if (tipo === 'premio') {
    previa = Number(String(valorPremio).replace(',', '.')) || null
  }
  const semValorHora = (tipo === 'adicional' || tipo === 'retrabalho') ? escolhidos.filter(c => c.valorHora == null) : []

  function mudarTipo(t) {
    setTipo(t); setErro(''); setPartes(null)
    if (t === 'tarefa' || t === 'retrabalho') setLocais(new Set())
  }
  function alternarColab(id) {
    setPartes(null)
    setColabs(cs => cs.includes(id) ? cs.filter(x => x !== id) : [...cs, id])
  }
  function alternarLocais(ids, ligar) {
    setLocais(s => {
      const n = new Set(s)
      const on = ligar ?? !ids.every(id => n.has(id))
      ids.forEach(id => on ? n.add(id) : n.delete(id))
      return n
    })
  }

  async function salvar(e) {
    e.preventDefault()
    setErro('')
    if (!escolhidos.length) return setErro('Escolha quem fez.')
    if (temItem && !servico) return setErro('Escolha o serviço.')
    if (temItem && !itens.length) return setErro('Escolha pelo menos um local na grade.')
    if (tipo === 'tarefa' && itens.some(i => i.pct <= 0)) return setErro('Há local escolhido sem % disponível.')
    if (comDivisao && Math.abs(somaDivisao - 100) > 0.001) return setErro(`A divisão precisa somar 100% (hoje ${num(somaDivisao)}%).`)
    if (quando === 'informar') {
      if (!inicio) return setErro('Informe o início.')
      if (ed && !termino) return setErro('Informe o término.')
      if (termino && new Date(termino) <= new Date(inicio)) return setErro('O término precisa ser depois do início.')
    }
    if (tipo === 'adicional' && !descricao.trim()) return setErro('Descreva o que foi feito.')
    if (tipo === 'retrabalho' && !causa.trim()) return setErro('Informe a causa do retrabalho.')
    if (tipo === 'improdutivo' && !motivo) return setErro('Escolha o motivo.')
    if (tipo === 'premio' && !(previa > 0)) return setErro('Informe o valor do prêmio.')

    const p = {
      tipo, obra_id: obraId, inicio: quando === 'agora' ? new Date().toISOString() : ini, termino: fim,
      descricao: descricao.trim() || null, causa: causa.trim() || null, motivo_improdutivo: motivo || null,
      valor_total: tipo === 'premio' ? previa : null,
      itens: temItem ? itens.map(i => ({ tarefa_id: i.tarefa.id, local_id: i.local.id, percentual: tipo === 'tarefa' ? i.pct : null })) : [],
      colaboradores: escolhidos.map(c => ({ id: c.id, participacao: comDivisao ? Number(divisao[c.id]) : null })),
    }
    setSalvando(true)
    const { error } = ed
      ? await supabase.rpc('editar_lancamento', { p_id: ed.id, p })
      : await supabase.rpc('lancar', { p })
    setSalvando(false)
    if (error) {
      setErro(erroLancamento(error, dados.colaboradores) || msgErro(error))
      carregarExecucao()
      return
    }
    aoSalvar(!fim)
  }

  const tiposPermitidos = Object.keys(TIPOS).filter(t => pode(`lancar_${t}`))
  const retroativo = pode('lancar_retroativo')

  return (
    <form onSubmit={salvar} className="novo">
      <section className="cartao">
        <h3>1. O que é</h3>
        <div className="chips grandes">
          {(ed ? [ed.tipo] : tiposPermitidos).map(t => (
            <button type="button" key={t} className={`chip ${tipo === t ? 'ligado' : ''}`} onClick={() => mudarTipo(t)}>{TIPOS[t]}</button>
          ))}
        </div>
        <p className="pequeno sutil">
          {tipo === 'tarefa' && 'Serviço da tabela, pago pelo preço do item.'}
          {tipo === 'retrabalho' && 'Refazer um serviço. Pago pelas horas (valor-hora da função), com a causa.'}
          {tipo === 'adicional' && 'Serviço fora da tabela. Pago pelas horas (valor-hora da função), vai para aprovação.'}
          {tipo === 'improdutivo' && 'Horas sem produção (chuva, treinamento…). Não paga, só registra.'}
          {tipo === 'premio' && 'Valor informado por quem lança, dividido entre os colaboradores.'}
        </p>
      </section>

      <section className="cartao">
        <h3>2. Quem fez</h3>
        <EscolherColaboradores dados={dados} escolhidos={colabs} alternar={alternarColab} usuarioId={usuario.id} />
        {comDivisao && escolhidos.length > 1 && (
          <div className="divisao">
            <p className="pequeno">
              Divisão do valor {partes ? '(editada)' : '(padrão: 60% oficiais / 40% ajudantes)'}
              {partes && <button type="button" className="mini secundario" onClick={() => setPartes(null)}>Voltar ao padrão</button>}
            </p>
            {escolhidos.map(c => (
              <label key={c.id} className="item-pct">
                <span>{c.nome.split(' ').slice(0, 2).join(' ')} <small className="sutil">{c.funcao?.nome}</small></span>
                <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={divisao[c.id] ?? ''}
                  onChange={e => setPartes({ ...divisao, [c.id]: e.target.value })} />
              </label>
            ))}
            <p className={`pequeno ${Math.abs(somaDivisao - 100) > 0.001 ? 'erro' : 'sutil'}`}>Soma: {num(somaDivisao)}%</p>
          </div>
        )}
        {semValorHora.length > 0 && (
          <p className="erro pequeno">Sem valor-hora nesta obra: {semValorHora.map(c => c.funcao?.nome ?? `${c.nome} (sem função)`).join(', ')}. Peça ao gestor para cadastrar em Obras → Valor por função.</p>
        )}
      </section>

      {temItem && (
        <section className="cartao">
          <h3>3. Serviço</h3>
          <EscolherTarefa servicos={servicos} locais={dados.locais} chave={chaveServico} escolher={escolherServico} />
        </section>
      )}

      {temItem && servico && (
        <section className="cartao">
          <h3>4. Onde <span className="sutil pequeno">({NIVEIS[servico.nivel]}{servico.nivel === 'apto' ? ': toque no pavimento para pegar a linha inteira' : ''})</span></h3>
          <GradeLocais locais={dados.locais} nivel={servico.nivel} torres={servico.torres} execucao={execucao}
            selecionados={locais} alternar={alternarLocais} travar={tipo === 'tarefa'} />
          {tipo === 'tarefa' && (
            <>
              <div className="linha pct">
                <span className="pequeno">Quanto vai fazer em cada local:</span>
                <div className="chips">
                  {[100, 75, 60, 50, 40, 25].map(p => (
                    <button type="button" key={p} className={`chip ${!pctLocal.size && Number(pct) === p ? 'ligado' : ''}`} onClick={() => { setPct(p); setPctLocal(new Map()) }}>{p}%</button>
                  ))}
                  <input type="number" min="1" max="100" inputMode="numeric" value={pct} onChange={e => { setPct(e.target.value); setPctLocal(new Map()) }} className="pct-livre" />
                </div>
              </div>
              {ed && itens.length > 0 && (
                <div className="itens-pct">
                  {itens.map(i => (
                    <label key={i.local.id} className="item-pct">
                      <span>{i.local.caminho || i.local.nome}</span>
                      <select value={i.pedido} onChange={e => setPctLocal(new Map(pctLocal).set(i.local.id, Number(e.target.value)))}>
                        {[...new Set([10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, i.pedido])].sort((a, b) => a - b).map(v => <option key={v} value={v}>{v}%</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              {cortados.length > 0 && (
                <p className="pequeno aviso">Só cabe menos em: {cortados.map(i => `${i.local.caminho || i.local.nome} (${i.pct}%)`).join(', ')}</p>
              )}
            </>
          )}
          <p className="pequeno">{locais.size} local(is) escolhido(s){locais.size > 0 && <button type="button" className="mini secundario" onClick={() => setLocais(new Set())}>Limpar</button>}</p>
        </section>
      )}

      <section className="cartao">
        <h3>{temItem ? '5' : '3'}. Detalhes e horário</h3>
        {tipo === 'adicional' && <label>O que foi feito<textarea value={descricao} onChange={e => setDescricao(e.target.value)} rows="2" required /></label>}
        {tipo === 'premio' && (
          <>
            <label>Motivo do prêmio<textarea value={descricao} onChange={e => setDescricao(e.target.value)} rows="2" required /></label>
            <label>Valor total (R$)<input inputMode="decimal" value={valorPremio} onChange={e => setValorPremio(e.target.value)} required /></label>
          </>
        )}
        {tipo === 'retrabalho' && <label>Causa do retrabalho<textarea value={causa} onChange={e => setCausa(e.target.value)} rows="2" required /></label>}
        {tipo === 'improdutivo' && (
          <>
            <label>Motivo
              <select value={motivo} onChange={e => setMotivo(e.target.value)} required>
                <option value="">Escolha…</option>
                {MOTIVOS_IMPRODUTIVO.map(m => <option key={m}>{m}</option>)}
              </select>
            </label>
            <label>Observação (opcional)<input value={descricao} onChange={e => setDescricao(e.target.value)} /></label>
          </>
        )}

        {!ed && (
          <div className="chips grandes">
            <button type="button" className={`chip ${quando === 'agora' ? 'ligado' : ''}`} onClick={() => setQuando('agora')}>Começar agora</button>
            {retroativo && <button type="button" className={`chip ${quando === 'informar' ? 'ligado' : ''}`} onClick={() => setQuando('informar')}>Informar horário</button>}
          </div>
        )}
        {quando === 'agora'
          ? <p className="pequeno sutil">Começa agora ({hora(new Date().toISOString())}) e fica em andamento até você concluir.</p>
          : (
            <div className="linha">
              <label>Início<input type="datetime-local" value={inicio} onChange={e => setInicio(e.target.value)} max={paraInput()} required /></label>
              <label>Término {!ed && <span className="pequeno">(vazio = ainda fazendo)</span>}
                <input type="datetime-local" value={termino} onChange={e => setTermino(e.target.value)} max={paraInput()} />
              </label>
            </div>
          )}
        {horas != null && (
          <p className="pequeno sutil">
            {num(horas)} h, sem o almoço (12:00–13:12)
            {fora > 0 && <b className="aviso-fora"> · {num(fora)} h fora do expediente</b>}
          </p>
        )}
      </section>

      <div className="rodape-lancar">
        {previa != null && pode('ver_valores') && <span className="previa">{tipo === 'tarefa' && fim == null ? 'Reservado: ' : 'Valor: '}<b>{brl(previa)}</b></span>}
        {erro && <p className="erro">{erro}</p>}
        {ed && <button type="button" className="secundario" onClick={aoCancelar}>Cancelar</button>}
        <button disabled={salvando} className="grande">
          {salvando ? 'Salvando…' : ed ? 'Salvar alterações' : fim ? 'Lançar (concluído)' : 'Iniciar'}
        </button>
      </div>
    </form>
  )
}

// Busca de colaboradores: os que trabalharam com você recentemente aparecem primeiro
export function EscolherColaboradores({ dados, escolhidos, alternar, usuarioId }) {
  const [busca, setBusca] = useState('')
  const recentes = useMemo(() => {
    const ids = []
    for (const l of [...(dados.abertos ?? []), ...(dados.recentes ?? [])]) {
      if (l.lancado_por !== usuarioId) continue
      for (const c of l.colaboradores) if (!ids.includes(c.id)) ids.push(c.id)
    }
    return ids
  }, [dados.abertos, dados.recentes, usuarioId])
  const ocupados = useMemo(() => new Set((dados.abertos ?? []).flatMap(l => l.colaboradores.map(c => c.id))), [dados.abertos])

  const termo = busca.trim().toLowerCase()
  const porId = new Map(dados.colaboradores.map(c => [c.id, c]))
  const lista = termo
    ? dados.colaboradores.filter(c => c.nome.toLowerCase().includes(termo) || c.matricula === termo || c.funcao?.nome.toLowerCase().includes(termo)).slice(0, 40)
    : recentes.map(id => porId.get(id)).filter(Boolean).slice(0, 15)

  return (
    <>
      {escolhidos.length > 0 && (
        <div className="chips escolhidos">
          {escolhidos.map(id => porId.get(id)).filter(Boolean).map(c => (
            <button type="button" key={c.id} className="chip ligado" onClick={() => alternar(c.id)}>{c.nome.split(' ').slice(0, 2).join(' ')} ✕</button>
          ))}
        </div>
      )}
      <input type="search" placeholder="Buscar pelo nome, matrícula ou função" value={busca} onChange={e => setBusca(e.target.value)} className="busca-larga" />
      {!termo && !recentes.length && <p className="pequeno sutil">Digite para buscar. Quem trabalhar com você vai aparecer aqui depois.</p>}
      {!termo && recentes.length > 0 && <p className="pequeno sutil">Trabalharam com você recentemente:</p>}
      <div className="lista-colabs">
        {lista.map(c => (
          <button type="button" key={c.id} className={`colab ${escolhidos.includes(c.id) ? 'sel' : ''}`} onClick={() => alternar(c.id)}>
            <span>{c.nome}</span>
            <small>{c.funcao?.nome ?? 'sem função'}{ocupados.has(c.id) ? ' · em tarefa aberta' : ''}</small>
          </button>
        ))}
        {termo && !lista.length && <p className="pequeno sutil">Ninguém encontrado.</p>}
      </div>
    </>
  )
}

// Junta as tarefas com a mesma descrição, código e nível (ex.: a mesma linha nas abas
// SERVIÇOS TAB e SERVIÇOS TC). Cada torre continua com a sua tarefa e o seu preço.
export function agruparServicos(tarefas) {
  const grupos = new Map()
  for (const t of tarefas) {
    const k = [t.nivel, t.codigo ?? '', t.descricao].join('|')
    if (!grupos.has(k)) grupos.set(k, { chave: k, descricao: t.descricao, codigo: t.codigo, disciplina: t.disciplina, nivel: t.nivel, tarefas: [] })
    if (t.preco_atual != null) grupos.get(k).tarefas.push(t)
  }
  return [...grupos.values()].map(g => ({
    ...g,
    // torres em que o serviço vale (null = todas, quando há uma tarefa sem torre)
    torres: !g.tarefas.length || g.tarefas.some(t => t.torre_id == null) ? null : g.tarefas.map(t => t.torre_id),
  }))
}

export function precoServico(s, nomeTorre) {
  if (!s.tarefas.length) return 'sem preço'
  const precos = new Set(s.tarefas.map(t => Number(t.preco_atual)))
  if (precos.size === 1) {
    const so = s.torres && s.torres.length === 1 ? ` (só ${nomeTorre(s.torres[0])})` : ''
    return brl([...precos][0]) + so
  }
  return s.tarefas.map(t => `${t.torre_id ? nomeTorre(t.torre_id) : 'demais'} ${brl(Number(t.preco_atual))}`).join(' · ')
}

export function EscolherTarefa({ servicos, locais, chave, escolher }) {
  const [busca, setBusca] = useState('')
  const [disc, setDisc] = useState('')
  const disciplinas = useMemo(() => [...new Set(servicos.map(t => t.disciplina))].sort(), [servicos])
  const nomes = useMemo(() => new Map(locais.filter(l => l.tipo === 'torre').map(l => [l.id, l.nome])), [locais])
  const nomeTorre = id => nomes.get(id) ?? 'torre inativa'
  const escolhida = servicos.find(t => t.chave === chave)
  if (escolhida) {
    return (
      <div className="tarefa-escolhida">
        <div>
          <b>{escolhida.descricao}</b>
          <p className="pequeno sutil">{escolhida.codigo} · {escolhida.disciplina} · por {NIVEIS[escolhida.nivel].toLowerCase()} · {precoServico(escolhida, nomeTorre)}</p>
        </div>
        <button type="button" className="secundario" onClick={() => escolher(null)}>Trocar</button>
      </div>
    )
  }
  const termo = busca.trim().toLowerCase()
  const lista = servicos.filter(t => (!disc || t.disciplina === disc) &&
    (!termo || t.descricao.toLowerCase().includes(termo) || (t.codigo || '').toLowerCase().startsWith(termo)))
  if (!servicos.length) return <p className="sutil">Esta obra ainda não tem tabela de preços. Peça ao gestor para importar.</p>
  return (
    <>
      {disciplinas.length > 1 && (
        <div className="chips">
          <button type="button" className={`chip ${!disc ? 'ligado' : ''}`} onClick={() => setDisc('')}>Todas</button>
          {disciplinas.map(d => <button type="button" key={d} className={`chip ${disc === d ? 'ligado' : ''}`} onClick={() => setDisc(d)}>{d}</button>)}
        </div>
      )}
      <input type="search" placeholder="Buscar por código ou descrição" value={busca} onChange={e => setBusca(e.target.value)} className="busca-larga" />
      <div className="lista-tarefas">
        {lista.slice(0, 60).map(t => (
          <button type="button" key={t.chave} className="tarefa" onClick={() => escolher(t.chave)} disabled={!t.tarefas.length}>
            <span>{t.descricao}</span>
            <small>{t.codigo} · {t.disciplina} · por {NIVEIS[t.nivel].toLowerCase()} · {precoServico(t, nomeTorre)}</small>
          </button>
        ))}
        {lista.length > 60 && <p className="pequeno sutil">Mais {lista.length - 60}… refine a busca.</p>}
      </div>
    </>
  )
}

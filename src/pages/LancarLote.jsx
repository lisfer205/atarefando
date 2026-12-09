import { useEffect, useMemo, useState } from 'react'
import { CalendarPlus, Copy, LayoutGrid, Plus, Printer, Trash2, Users } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, num, NIVEIS } from '../lib/util'
import { TIPOS, MOTIVOS_IMPRODUTIVO, divisaoPadrao, horasUteis, horasFora, todas, erroLancamento, EXPEDIENTE } from '../lib/lancamento'
import { montarArvore, interpretarLocais, descreverLocais, norm } from '../lib/locaisTexto'
import { imprimirFicha } from '../lib/ficha'
import { BotaoIcone } from '../components/ui'
import GradeLocais from '../components/GradeLocais'
import { EscolherColaboradores, agruparServicos } from './Lancar'

// Lançamento em lote: passar para o app várias tarefas de um dia (ex.: anotadas na ficha de papel).
// A equipe é escolhida uma vez; cada linha (com o seu dia) é um lançamento concluído.
// Dá para passar vários dias no mesmo lote.
// Tudo é gravado junto (lancar_lote): se uma linha tiver problema, nada entra.

const TIPOS_LOTE = ['tarefa', 'retrabalho', 'adicional', 'improdutivo']
const NIVEL_CURTO = { apto: 'apto', pavimento: 'pav', torre: 'torre', verba: 'verba' }
const isoDia = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10) }
const hoje = () => isoDia(new Date())
// próximo dia útil (sexta → segunda)
const proximoDia = dia => {
  const d = new Date(`${dia || hoje()}T12:00`)
  do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6)
  return isoDia(d)
}
const nomeDia = dia => { const t = new Date(`${dia}T12:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }); return t[0].toUpperCase() + t.slice(1) }
// horas do expediente num dia (8,8 seg–qui; 7,8 sex; 0 no fim de semana)
const expedienteDoDia = dia => {
  const a = new Date(`${dia}T00:00`), b = new Date(a.getTime() + 864e5)
  return Math.round((horasUteis(a, b) - horasFora(a, b)) * 100) / 100
}
let seq = 0
const novaLinha = (base = {}) => ({ k: `${Date.now()}-${seq++}`, dia: hoje(), tipo: 'tarefa', ini: '07:00', fim: '', serv: '', chave: null, loc: '', pct: 100, fora: [], obs: '', ...base })
const rotuloServico = s => `${s.codigo ? s.codigo + ' · ' : ''}${s.descricao} (${NIVEL_CURTO[s.nivel]})`
const vazia = l => !l.fim && !l.serv && !l.loc && !l.obs
const instante = (dia, h) => (dia && /^\d{1,2}:\d{2}$/.test(h) ? new Date(`${dia}T${h.padStart(5, '0')}`) : null)

// a tarefa (preço) que vale num local: a da torre dele ou a geral
export const tarefaDoLocal = (servico, local) => !servico || !local ? null
  : servico.tarefas.find(t => t.torre_id != null && t.torre_id === local.torre_id) ?? servico.tarefas.find(t => t.torre_id == null) ?? null

export default function LancarLote({ obra, dados, aoSalvar }) {
  const { pode, usuario } = useAuth()
  const chaveRascunho = `atarefando-lote-${obra.id}`
  const [r, setR] = useState(() => {
    try {
      const x = JSON.parse(localStorage.getItem(chaveRascunho))
      // rascunho antigo tinha um dia só, no topo
      if (x?.linhas?.length) return { equipe: [], partes: null, ...x, linhas: x.linhas.map(l => ({ ...l, dia: l.dia || x.dia || hoje() })) }
    } catch { /* rascunho inválido */ }
    return { equipe: [], partes: null, linhas: [novaLinha()] }
  })
  useEffect(() => { localStorage.setItem(chaveRascunho, JSON.stringify(r)) }, [r, chaveRascunho])
  const [gradeAberta, setGradeAberta] = useState(null)   // k da linha
  const [erro, setErro] = useState('')
  const [ok, setOk] = useState('')
  const [salvando, setSalvando] = useState(false)

  const servicos = useMemo(() => agruparServicos(dados.tarefas), [dados.tarefas])
  const porChave = useMemo(() => new Map(servicos.map(s => [s.chave, s])), [servicos])
  const arvore = useMemo(() => montarArvore(dados.locais), [dados.locais])
  const localPorId = useMemo(() => new Map(dados.locais.map(l => [l.id, l])), [dados.locais])
  const colabPorId = useMemo(() => new Map(dados.colaboradores.map(c => [c.id, c])), [dados.colaboradores])
  const equipe = r.equipe.map(id => colabPorId.get(id)).filter(Boolean)
  const tipos = TIPOS_LOTE.filter(t => pode(`lancar_${t}`))

  const mudar = (k, campos) => setR(x => ({ ...x, linhas: x.linhas.map(l => l.k === k ? { ...l, ...campos } : l) }))
  const alternarEquipe = id => setR(x => ({ ...x, partes: null, equipe: x.equipe.includes(id) ? x.equipe.filter(i => i !== id) : [...x.equipe, id] }))

  // serviço digitado: o texto da lista, ou só o código (se não repetir)
  function acharServico(texto) {
    const t = texto.trim()
    if (!t) return null
    const exato = servicos.find(s => rotuloServico(s) === t)
    if (exato) return exato.chave
    const porCodigo = servicos.filter(s => s.codigo && norm(s.codigo) === norm(t) && s.tarefas.length)
    return porCodigo.length === 1 ? porCodigo[0].chave : null
  }

  // tudo o que dá para saber de cada linha antes de gravar
  const analisadas = r.linhas.map((l, i) => {
    const servico = l.chave ? porChave.get(l.chave) : null
    const comItem = l.tipo === 'tarefa' || l.tipo === 'retrabalho'
    const loc = comItem && servico ? interpretarLocais(l.loc, servico.nivel, servico.torres, arvore) : { ids: [], erros: [] }
    const a = instante(l.dia, l.ini), b = instante(l.dia, l.fim)
    const horas = a && b ? horasUteis(a, b) : null
    const fora = a && b ? horasFora(a, b) : null
    const time = equipe.filter(c => !l.fora.includes(c.id))
    const problemas = []
    if (vazia(l)) return { l, n: i + 1, vazia: true, problemas }
    if (!l.dia) problemas.push('falta o dia')
    else if (l.dia > hoje()) problemas.push('dia no futuro')
    else if (!a) problemas.push('início inválido')
    if (!b) problemas.push('falta o fim')
    else if (a && b <= a) problemas.push('o fim precisa ser depois do início')
    if (!time.length) problemas.push('ninguém na equipe')
    if (comItem) {
      if (!servico) problemas.push(l.serv ? 'serviço não encontrado: escolha na lista' : 'falta o serviço')
      else if (!loc.ids.length && !loc.erros.length) problemas.push('falta o local')
      problemas.push(...loc.erros)
    }
    if (l.tipo === 'tarefa' && !(Number(l.pct) > 0 && Number(l.pct) <= 100)) problemas.push('% entre 1 e 100')
    if (l.tipo === 'adicional' && !l.obs.trim()) problemas.push('descreva o adicional')
    if (l.tipo === 'retrabalho' && !l.obs.trim()) problemas.push('informe a causa do retrabalho')
    if (l.tipo === 'improdutivo' && !l.obs) problemas.push('escolha o motivo')
    let valor = null
    if (l.tipo === 'tarefa' && servico && loc.ids.length) {
      valor = loc.ids.reduce((s, id) => {
        const local = localPorId.get(id), t = tarefaDoLocal(servico, local)
        return s + (t ? Number(t.preco_atual) * Number(local.peso) * (Number(l.pct) || 0) / 100 : 0)
      }, 0)
    } else if ((l.tipo === 'adicional' || l.tipo === 'retrabalho') && horas != null) {
      valor = time.reduce((s, c) => s + (c.valorHora ?? 0) * horas, 0)
    }
    return { l, n: i + 1, servico, loc, a, b, horas, fora, time, problemas, valor }
  })
  // mesma pessoa em duas linhas no mesmo horário
  const cheias = analisadas.filter(x => !x.vazia)
  for (const x of cheias) {
    for (const y of cheias) {
      if (y.n >= x.n || !x.a || !x.b || !y.a || !y.b) continue
      if (x.a < y.b && y.a < x.b && x.time.some(c => y.time.includes(c))) x.problemas.push(`horário em cima da linha ${y.n}`)
    }
  }
  const comProblema = cheias.filter(x => x.problemas.length)
  const totalHoras = cheias.reduce((s, x) => s + (x.horas ?? 0), 0)
  const totalFora = cheias.reduce((s, x) => s + (x.fora ?? 0), 0)
  const totalValor = cheias.reduce((s, x) => s + (x.valor ?? 0), 0)
  // resumo de cada dia (as linhas podem ser de vários dias)
  const porDia = new Map()
  for (const x of cheias) {
    if (!x.l.dia) continue
    const d = porDia.get(x.l.dia) ?? { horas: 0, fora: 0, linhas: 0 }
    d.horas += x.horas ?? 0; d.fora += x.fora ?? 0; d.linhas++
    porDia.set(x.l.dia, d)
  }

  function adicionar(copiar) {
    setR(x => {
      const ult = x.linhas[x.linhas.length - 1]
      const base = copiar === 'dia' ? { dia: proximoDia(ult?.dia), ini: '07:00' }
        : copiar && ult ? { ...ult, k: undefined, ini: ult.fim || ult.ini, fim: '' }
        : { dia: ult?.dia || hoje(), ini: ult?.fim || '07:00' }
      delete base.k
      return { ...x, linhas: [...x.linhas, novaLinha(base)] }
    })
  }

  async function gravar() {
    setErro(''); setOk('')
    if (!cheias.length) return setErro('Nenhuma linha preenchida.')
    if (comProblema.length) return setErro(`Corrija as linhas marcadas (${comProblema.map(x => x.n).join(', ')}).`)
    const usarPartes = r.partes && equipe.length > 1
    const p = cheias.map(x => {
      const l = x.l
      const comItem = l.tipo === 'tarefa' || l.tipo === 'retrabalho'
      const timeInteiro = x.time.length === equipe.length
      return {
        tipo: l.tipo, obra_id: obra.id, inicio: x.a.toISOString(), termino: x.b.toISOString(),
        descricao: l.tipo === 'adicional' ? l.obs.trim() : null,
        causa: l.tipo === 'retrabalho' ? l.obs.trim() : null,
        motivo_improdutivo: l.tipo === 'improdutivo' ? l.obs : null,
        itens: comItem ? x.loc.ids.map(id => ({ tarefa_id: tarefaDoLocal(x.servico, localPorId.get(id)).id, local_id: id, percentual: l.tipo === 'tarefa' ? Number(l.pct) : null })) : [],
        colaboradores: x.time.map(c => ({ id: c.id, participacao: l.tipo === 'tarefa' && usarPartes && timeInteiro ? Number(r.partes[c.id]) : null })),
      }
    })
    setSalvando(true)
    const { data, error } = await supabase.rpc('lancar_lote', { p })
    setSalvando(false)
    if (error) {
      // "Linha 3: ..." conta só as linhas preenchidas: volta para o número da tela
      const m = /^Linha (\d+): ([\s\S]*)$/.exec(error.message || '')
      const n = m ? cheias[Number(m[1]) - 1]?.n : null
      const amigavel = erroLancamento({ ...error, message: m ? m[2] : error.message }, dados.colaboradores)
      return setErro(n ? `Linha ${n}: ${amigavel || m[2]}` : (amigavel || msgErro(error)))
    }
    setOk(`${data.length} lançamento(s) gravado(s). Eles vão para a Aprovação.`)
    setR(x => ({ ...x, linhas: [novaLinha()] }))
    setGradeAberta(null)
    aoSalvar()
  }

  function limparTudo() {
    if (!confirm('Apagar todas as linhas deste rascunho?')) return
    setR(x => ({ ...x, linhas: [novaLinha()] })); setOk(''); setErro('')
  }

  const divisao = r.partes ?? divisaoPadrao(equipe)
  const somaDivisao = equipe.reduce((s, c) => s + (Number(divisao[c.id]) || 0), 0)

  return (
    <div className="lote">
      <section className="cartao">
        <div className="lote-topo">
          <p className="pequeno sutil">Cada linha vira um lançamento concluído e vai para a Aprovação. Dá para passar vários dias de uma vez: cada linha tem o seu dia. O rascunho fica guardado neste aparelho até você gravar.</p>
          <button type="button" className="secundario" onClick={() => imprimirFicha({ obra, servicos, arvore })}>
            <Printer size={16} /> Ficha de papel
          </button>
        </div>
        <h3>Equipe</h3>
        <EscolherColaboradores dados={dados} escolhidos={r.equipe} alternar={alternarEquipe} usuarioId={usuario.id} />
        {equipe.length > 1 && (
          <details className="divisao">
            <summary className="pequeno">Divisão do valor das tarefas {r.partes ? '(editada)' : '(padrão: 60% oficiais / 40% ajudantes)'}</summary>
            {equipe.map(c => (
              <label key={c.id} className="item-pct">
                <span>{c.nome.split(' ').slice(0, 2).join(' ')} <small className="sutil">{c.funcao?.nome}</small></span>
                <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={divisao[c.id] ?? ''}
                  onChange={e => setR({ ...r, partes: { ...divisao, [c.id]: e.target.value } })} />
              </label>
            ))}
            <p className={`pequeno ${Math.abs(somaDivisao - 100) > 0.001 ? 'erro' : 'sutil'}`}>
              Soma: {num(somaDivisao)}% · vale nas linhas com a equipe inteira; nas outras, a divisão padrão.
              {r.partes && <button type="button" className="mini secundario" onClick={() => setR({ ...r, partes: null })}>Voltar ao padrão</button>}
            </p>
          </details>
        )}
      </section>

      <datalist id="servicos-lote">
        {servicos.filter(s => s.tarefas.length).map(s => <option key={s.chave} value={rotuloServico(s)} />)}
      </datalist>

      <section className="cartao">
        <h3>Tarefas</h3>
        <div className="lote-cab pequeno sutil" aria-hidden="true">
          <span>#</span><span>Dia</span><span>Tipo</span><span>Início</span><span>Fim</span><span>Serviço (código ou nome)</span><span>Locais</span><span>%</span><span>Valor</span><span />
        </div>
        {analisadas.map((x, i) => {
          const l = x.l
          const comItem = l.tipo === 'tarefa' || l.tipo === 'retrabalho'
          const semAlguem = l.fora.length > 0
          const novoDia = l.dia && l.dia !== analisadas[i - 1]?.l.dia
          const resumoDia = novoDia ? porDia.get(l.dia) : null
          const exp = novoDia ? expedienteDoDia(l.dia) : 0
          return (
            <div key={l.k}>
              {novoDia && (
                <div className="lote-dia">
                  <b>{nomeDia(l.dia)}</b>
                  {resumoDia && <span className="sutil"> · {num(resumoDia.horas)} h{exp > 0 ? ` de ${num(exp)} h do expediente` : ' (sem expediente)'}</span>}
                  {resumoDia?.fora > 0 && <b className="aviso-fora"> · {num(resumoDia.fora)} h fora</b>}
                </div>
              )}
            <div className={`lote-linha ${x.problemas.length ? 'com-erro' : ''} ${x.vazia ? 'vazia' : ''}`}>
              <div className="lote-campos">
                <span className="lote-n">{x.n}</span>
                <input type="date" value={l.dia} max={hoje()} onChange={e => mudar(l.k, { dia: e.target.value })} aria-label="Dia" className="lote-data" />
                <select value={l.tipo} onChange={e => mudar(l.k, { tipo: e.target.value, obs: '' })} aria-label="Tipo">
                  {tipos.map(t => <option key={t} value={t}>{TIPOS[t]}</option>)}
                </select>
                <input type="time" value={l.ini} onChange={e => mudar(l.k, { ini: e.target.value })} aria-label="Início" />
                <input type="time" value={l.fim} onChange={e => mudar(l.k, { fim: e.target.value })} aria-label="Fim" />
                {comItem ? (
                  <>
                    <input className="lote-serv" list="servicos-lote" value={l.serv} placeholder="código ou nome"
                      onChange={e => mudar(l.k, { serv: e.target.value, chave: acharServico(e.target.value) })} aria-label="Serviço" />
                    <input className="lote-loc" value={l.loc} placeholder={x.servico ? exemploLocal(x.servico, arvore) : 'locais'}
                      onChange={e => mudar(l.k, { loc: e.target.value })} aria-label="Locais" disabled={!x.servico} />
                  </>
                ) : l.tipo === 'improdutivo' ? (
                  <select className="lote-largo" value={l.obs} onChange={e => mudar(l.k, { obs: e.target.value })} aria-label="Motivo">
                    <option value="">Motivo…</option>
                    {MOTIVOS_IMPRODUTIVO.map(m => <option key={m}>{m}</option>)}
                  </select>
                ) : (
                  <input className="lote-largo" value={l.obs} placeholder="o que foi feito" onChange={e => mudar(l.k, { obs: e.target.value })} aria-label="Descrição" />
                )}
                {l.tipo === 'tarefa'
                  ? <input type="number" min="1" max="100" inputMode="numeric" value={l.pct} onChange={e => mudar(l.k, { pct: e.target.value })} aria-label="%" className="lote-pct" />
                  : <span />}
                <span className="lote-valor">{x.valor != null && pode('ver_valores') ? brl(x.valor) : ''}</span>
                <span className="lote-botoes">
                  {comItem && x.servico && <BotaoIcone icone={LayoutGrid} titulo="Escolher na grade" aoClicar={() => setGradeAberta(gradeAberta === l.k ? null : l.k)} className={gradeAberta === l.k ? 'ligado' : ''} />}
                  <BotaoIcone icone={Users} titulo="Quem fez esta linha" aoClicar={() => mudar(l.k, { verEquipe: !l.verEquipe })} className={semAlguem || l.verEquipe ? 'ligado' : ''} />
                  <BotaoIcone icone={Trash2} titulo="Tirar a linha" perigo aoClicar={() => setR(y => ({ ...y, linhas: y.linhas.length > 1 ? y.linhas.filter(z => z.k !== l.k) : [novaLinha()] }))} />
                </span>
              </div>
              {l.tipo === 'retrabalho' && (
                <input className="lote-obs" value={l.obs} placeholder="causa do retrabalho" onChange={e => mudar(l.k, { obs: e.target.value })} aria-label="Causa" />
              )}
              {(l.verEquipe || semAlguem) && (
                <div className="chips lote-equipe">
                  {equipe.map(c => (
                    <button type="button" key={c.id} className={`chip ${l.fora.includes(c.id) ? '' : 'ligado'}`}
                      onClick={() => mudar(l.k, { fora: l.fora.includes(c.id) ? l.fora.filter(i => i !== c.id) : [...l.fora, c.id] })}>
                      {c.nome.split(' ').slice(0, 2).join(' ')}
                    </button>
                  ))}
                  {!equipe.length && <span className="pequeno sutil">Escolha a equipe do dia acima.</span>}
                </div>
              )}
              {!x.vazia && (
                <p className="pequeno lote-resumo">
                  {x.servico && <span className="sutil">{x.servico.descricao} · por {NIVEIS[x.servico.nivel].toLowerCase()}</span>}
                  {x.loc.ids.length > 0 && <span> · {x.loc.ids.length} local(is): {descreverLocais(x.loc.ids, x.servico.nivel, x.servico.torres, arvore)}</span>}
                  {x.horas != null && <span className="sutil"> · {num(x.horas)} h</span>}
                  {x.fora > 0 && <b className="aviso-fora"> ({num(x.fora)} h fora do expediente)</b>}
                  {semAlguem && <span className="sutil"> · sem {l.fora.map(id => colabPorId.get(id)?.nome.split(' ')[0]).join(', ')}</span>}
                  {x.problemas.length > 0 && <span className="lote-erro"> · {x.problemas.join(' · ')}</span>}
                </p>
              )}
              {gradeAberta === l.k && x.servico && (
                <GradeLinha obraId={obra.id} servico={x.servico} dados={dados} ids={x.loc.ids} tipo={l.tipo}
                  mudar={ids => mudar(l.k, { loc: descreverLocais(ids, x.servico.nivel, x.servico.torres, arvore) })} />
              )}
            </div>
            </div>
          )
        })}
        <div className="acoes">
          <button type="button" className="secundario" onClick={() => adicionar(false)}><Plus size={16} /> Linha</button>
          <button type="button" className="secundario" onClick={() => adicionar(true)}><Copy size={16} /> Repetir a última</button>
          <button type="button" className="secundario" onClick={() => adicionar('dia')}><CalendarPlus size={16} /> Próximo dia</button>
          {analisadas.some((x, i) => i > 0 && x.l.dia && analisadas[i - 1].l.dia && x.l.dia < analisadas[i - 1].l.dia) && (
            <button type="button" className="secundario" onClick={() => setR(y => ({ ...y, linhas: [...y.linhas].sort((a, b) => (a.dia || '').localeCompare(b.dia || '') || a.ini.localeCompare(b.ini)) }))}>Ordenar por dia</button>
          )}
          <button type="button" className="secundario perigo" onClick={limparTudo}>Limpar</button>
        </div>
        <p className="pequeno sutil">
          Locais: pavimentos <b>5 a 8</b> ou <b>5, 7</b>; aptos <b>501-504</b> ou o andar inteiro <b>5º</b>; com mais de uma torre, o nome dela na frente (<b>AB 5 a 8; C 3</b>); área comum pelo nome (<b>subsolo</b>).
          Expediente: {EXPEDIENTE}.
        </p>
      </section>

      <div className="rodape-lancar">
        <span className="previa">
          {cheias.length} linha(s){porDia.size > 1 ? ` em ${porDia.size} dias` : ''} · {num(totalHoras)} h
          {porDia.size === 1 && (() => { const exp = expedienteDoDia([...porDia.keys()][0]); return exp > 0 ? ` de ${num(exp)} h do expediente` : ' (dia sem expediente)' })()}
          {totalFora > 0 && <b className="aviso-fora"> · {num(totalFora)} h fora</b>}
          {pode('ver_valores') && totalValor > 0 && <> · <b>{brl(totalValor)}</b></>}
        </span>
        {erro && <p className="erro">{erro}</p>}
        {ok && <p className="ok">{ok}</p>}
        <button type="button" className="grande" disabled={salvando || !cheias.length} onClick={gravar}>
          {salvando ? 'Gravando…' : `Gravar ${cheias.length || ''} lançamento(s)`}
        </button>
      </div>
    </div>
  )
}

// dica do campo de locais conforme o nível do serviço
function exemploLocal(servico, arvore) {
  const varias = (servico.torres ? servico.torres.length : arvore.torres.length) > 1
  const t = varias ? 'AB ' : ''
  if (servico.nivel === 'pavimento') return `${t}5 a 8`
  if (servico.nivel === 'apto') return `${t}501-504 ou ${t}5º`
  if (servico.nivel === 'torre') return varias ? 'AB, C' : 'torre'
  return 'torre ou área comum'
}

// grade de uma linha (cores do que já foi feito); escolher na grade reescreve o texto dos locais
function GradeLinha({ obraId, servico, dados, ids, tipo, mudar }) {
  const [linhas, setLinhas] = useState([])
  const idsTarefas = servico.tarefas.map(t => t.id).join(',')
  useEffect(() => {
    todas(() => supabase.from('execucao_itens').select('tarefa_id,local_id,percentual,em_execucao')
      .eq('obra_id', obraId).in('tarefa_id', idsTarefas.split(',').map(Number)).order('tarefa_id').order('local_id'))
      .then(setLinhas).catch(() => setLinhas([]))
  }, [obraId, idsTarefas])
  const localPorId = useMemo(() => new Map(dados.locais.map(l => [l.id, l])), [dados.locais])
  const execucao = useMemo(() => new Map(linhas
    .filter(l => tarefaDoLocal(servico, localPorId.get(l.local_id))?.id === l.tarefa_id)
    .map(l => [l.local_id, l])), [linhas, servico, localPorId])
  const sel = new Set(ids)
  function alternar(lista, ligar) {
    const n = new Set(sel)
    const on = ligar ?? !lista.every(id => n.has(id))
    lista.forEach(id => on ? n.add(id) : n.delete(id))
    mudar([...n])
  }
  return (
    <div className="lote-grade">
      <GradeLocais locais={dados.locais} nivel={servico.nivel} torres={servico.torres} execucao={execucao}
        selecionados={sel} alternar={alternar} travar={tipo === 'tarefa'} />
    </div>
  )
}

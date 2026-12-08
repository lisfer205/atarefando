import { useEffect, useMemo, useState } from 'react'
import { NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, lerCSV, paraNumero, NIVEIS } from '../lib/util'
import { todas } from '../lib/lancamento'
import { EyeOff, Eye, Pencil, Plus, Trash2 } from 'lucide-react'
import { BotaoIcone, EnviarArquivo, Janela } from '../components/ui'
import AssistenteTorre, { AptosPorAla } from '../components/AssistenteTorre'

const ehFK = e => /foreign key/i.test(e?.message ?? '')

export default function Obra() {
  const { id } = useParams()
  const { pode } = useAuth()
  const [obra, setObra] = useState(null)
  const [editando, setEditando] = useState(false)
  const carregar = () => supabase.from('obras').select('*').eq('id', id).maybeSingle().then(({ data }) => setObra(data ?? false))
  useEffect(() => { carregar() }, [id])

  if (obra === null) return <p>Carregando…</p>
  if (obra === false) return <p>Obra não encontrada ou sem acesso.</p>
  return (
    <>
      <div className="titulo-obra">
        <h2>{obra.nome} <span className="sutil">{obra.sigla}</span>{!obra.ativa && <span className="etiqueta">encerrada</span>}</h2>
        {obra.cidade && <span className="sutil">{obra.cidade}</span>}
        {pode('cad_obras') && <BotaoIcone icone={Pencil} titulo="Editar, encerrar ou excluir a obra" aoClicar={() => setEditando(true)} />}
      </div>
      {editando && <EditarObra obra={obra} aoFechar={() => setEditando(false)} aoSalvar={() => { setEditando(false); carregar() }} />}
      <nav className="abas">
        <NavLink end to={`/obras/${id}`}>Locais</NavLink>
        <NavLink to={`/obras/${id}/tarefas`}>Tarefas e preços</NavLink>
        <NavLink to={`/obras/${id}/funcoes`}>Valor por função</NavLink>
      </nav>
      <Routes>
        <Route index element={<Locais obra={obra} />} />
        <Route path="tarefas" element={<Tarefas obra={obra} />} />
        <Route path="funcoes" element={<ValorFuncao obra={obra} />} />
      </Routes>
    </>
  )
}

// Editar nome/sigla/cidade · encerrar/reabrir · excluir (só sem lançamentos, digitando o nome)
function EditarObra({ obra, aoFechar, aoSalvar }) {
  const navegar = useNavigate()
  const [f, setF] = useState({ nome: obra.nome, sigla: obra.sigla ?? '', cidade: obra.cidade ?? '' })
  const [excluir, setExcluir] = useState(null)   // texto digitado
  const [erro, setErro] = useState('')

  async function salvar(e) {
    e.preventDefault()
    setErro('')
    const { error } = await supabase.from('obras').update({
      nome: f.nome.trim(), sigla: f.sigla.trim().toUpperCase() || null, cidade: f.cidade.trim() || null,
    }).eq('id', obra.id)
    if (error) return setErro(/duplicate/i.test(error.message) ? 'Já existe obra com esse nome ou sigla.' : msgErro(error))
    aoSalvar()
  }
  async function encerrar(ativa) {
    const { error } = await supabase.from('obras').update({ ativa }).eq('id', obra.id)
    if (error) return setErro(msgErro(error))
    aoSalvar()
  }
  async function apagar() {
    setErro('')
    const { error } = await supabase.from('obras').delete().eq('id', obra.id)
    if (error) return setErro(ehFK(error)
      ? 'Esta obra já tem lançamentos e não pode ser excluída. Use "Encerrar obra": ela some do Lançar, mas o histórico fica.'
      : msgErro(error))
    navegar('/obras')
  }

  return (
    <Janela titulo="Editar obra" aoFechar={aoFechar}>
      <form onSubmit={salvar}>
        <label>Nome da obra<input value={f.nome} onChange={e => setF({ ...f, nome: e.target.value })} required autoFocus /></label>
        <div className="linha">
          <label>Sigla<input value={f.sigla} onChange={e => setF({ ...f, sigla: e.target.value })} maxLength={6} placeholder="Até 6 letras" /></label>
          <label>Cidade<input value={f.cidade} onChange={e => setF({ ...f, cidade: e.target.value })} placeholder="Ex.: Goiânia" /></label>
        </div>
        <button>Salvar</button>
      </form>
      <hr />
      <div className="zona-perigo">
        <p className="pequeno">{obra.ativa
          ? 'Encerrar: a obra sai do Lançar e das escolhas, mas os lançamentos e relatórios continuam.'
          : 'A obra está encerrada. Reabrir volta a permitir lançamentos.'}</p>
        <button type="button" className="secundario" onClick={() => encerrar(!obra.ativa)}>{obra.ativa ? 'Encerrar obra' : 'Reabrir obra'}</button>
        {excluir == null ? (
          <button type="button" className="perigo" onClick={() => setExcluir('')}>Excluir obra…</button>
        ) : (
          <>
            <p className="pequeno">Excluir apaga a obra com torres, áreas, tarefas e preços. Só é possível se ela não tiver nenhum lançamento.
              Para confirmar, digite <b>{obra.nome}</b>:</p>
            <input value={excluir} onChange={e => setExcluir(e.target.value)} placeholder={obra.nome} />
            <button type="button" className="perigo-cheio" disabled={excluir.trim() !== obra.nome} onClick={apagar}>Excluir de vez</button>
          </>
        )}
      </div>
      {erro && <p className="erro">{erro}</p>}
    </Janela>
  )
}

// ---------------------------------------------------------------------------
// Locais: torres → pavimentos → aptos, e áreas comuns
// ---------------------------------------------------------------------------
function Locais({ obra }) {
  const { pode } = useAuth()
  const edita = pode('cad_locais')
  const [locais, setLocais] = useState(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [assistente, setAssistente] = useState(false)
  const [editandoTorre, setEditandoTorre] = useState(null)   // id
  const [area, setArea] = useState({ nome: '', torre: '' })

  const carregar = () =>
    todas(() => supabase.from('locais').select('*').eq('obra_id', obra.id).order('ordem').order('nome').order('id'))
      .then(setLocais).catch(e => setErro(msgErro(e)))
  useEffect(() => { carregar() }, [obra.id])

  const arvore = useMemo(() => {
    if (!locais) return []
    const filhos = pai => locais.filter(l => l.pai_id === pai)
    return filhos(null).filter(t => t.tipo === 'torre').map(t => ({
      ...t,
      pavimentos: filhos(t.id).filter(p => p.tipo === 'pavimento').sort((a, b) => b.ordem - a.ordem).map(p => ({ ...p, aptos: filhos(p.id) })),
    }))
  }, [locais])

  const descendentes = id => {
    const ids = [id]
    for (let i = 0; i < ids.length; i++) for (const l of locais) if (l.pai_id === ids[i]) ids.push(l.id)
    return ids
  }

  async function executar(promessa, ok) {
    setErro(''); setAviso('')
    const { error } = await promessa
    if (error) { setErro(msgErro(error)); return false }
    if (ok) setAviso(ok)
    carregar()
    return true
  }

  async function renomear(l, rotulo) {
    const v = prompt(`Novo nome ${rotulo}:`, l.nome)
    if (!v?.trim() || v.trim() === l.nome) return
    executar(supabase.from('locais').update({ nome: v.trim() }).eq('id', l.id))
  }

  // Excluir só sem lançamento; com lançamento, oferece desativar (some do Lançar, histórico fica)
  async function excluir(l, rotulo) {
    if (!confirm(`Excluir ${rotulo} ${l.nome}${l.tipo !== 'apto' && l.tipo !== 'area_comum' ? ' com tudo o que tem dentro' : ''}?`)) return
    setErro(''); setAviso('')
    const { error } = await supabase.from('locais').delete().eq('id', l.id)
    if (!error) return carregar()
    if (!ehFK(error)) return setErro(msgErro(error))
    if (confirm(`${rotulo[0].toUpperCase() + rotulo.slice(1)} ${l.nome} já tem lançamentos e não pode ser excluído.\n\nDesativar? Some do Lançar, mas o histórico fica.`)) {
      ativar(l, false)
    }
  }
  const ativar = (l, ativo) => executar(supabase.from('locais').update({ ativo }).in('id', descendentes(l.id)),
    ativo ? `${l.nome} reativado.` : `${l.nome} desativado.`)

  async function mudarPeso(p) {
    const v = prompt(`Peso do ${p.nome} (1 = pavimento tipo inteiro; 0,5 = meio pavimento tipo):`, String(p.peso).replace('.', ','))
    if (v == null) return
    executar(supabase.from('locais').update({ peso: paraNumero(v) }).eq('id', p.id))
  }

  async function novoApto(p, t) {
    // torre com alas: pergunta a ala (sugere a do último apto do andar)
    const alas = [...new Set(t.pavimentos.flatMap(x => x.aptos.map(a => a.ala)).filter(Boolean))]
    let ala = null
    if (alas.length) {
      const v = prompt(`Em qual ala? (${alas.join(', ')})`, p.aptos.at(-1)?.ala ?? alas[0])
      if (v == null) return
      ala = v.trim().toUpperCase() || null
    }
    const ultimo = [...p.aptos].reverse().find(a => (a.ala ?? null) === ala)
    const sugestao = ultimo ? String(Number(ultimo.nome.replace(/\D+$/, '')) + 1 || '') + (ultimo.nome.match(/\D+$/)?.[0] ?? '') : ''
    const v = prompt(`Nome do novo apto no ${p.nome}${ala ? `, ala ${ala}` : ''}:`, sugestao)
    if (!v?.trim()) return
    executar(supabase.from('locais').insert({ obra_id: obra.id, pai_id: p.id, tipo: 'apto', nome: v.trim(), ala, ordem: p.aptos.length + 1 }))
  }

  async function novoPavimento(t) {
    const topo = t.pavimentos.length ? Math.max(...t.pavimentos.map(p => p.ordem)) + 1 : 1
    const v = prompt('Número do novo pavimento:', String(topo))
    if (!v?.trim() || !(+v >= 0)) return
    const nome = prompt('Nome (vazio = só o número; ex.: Cobertura):', '') ?? ''
    executar(supabase.from('locais').insert({ obra_id: obra.id, pai_id: t.id, tipo: 'pavimento', nome: nome.trim() || `${+v}º Pavimento`, ordem: +v }))
  }

  async function criarArea(e) {
    e.preventDefault()
    const ok = await executar(supabase.from('locais').insert({ obra_id: obra.id, pai_id: area.torre ? +area.torre : null, tipo: 'area_comum', nome: area.nome.trim() }))
    if (ok) setArea({ ...area, nome: '' })
  }

  if (!locais) return <p>Carregando…</p>
  const areas = locais.filter(l => l.tipo === 'area_comum')
  const nomeTorre = id => arvore.find(t => t.id === id)?.nome

  return (
    <>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="ok">{aviso}</p>}
      {edita && (
        <div className="linha">
          <button type="button" onClick={() => setAssistente(true)}><Plus size={16} /> Nova torre</button>
        </div>
      )}
      {assistente && <AssistenteTorre obraId={obra.id} torres={arvore} aoFechar={() => setAssistente(false)}
        aoCriar={() => { setAssistente(false); setAviso('Torre criada.'); carregar() }} />}

      {arvore.map(t => {
        const somaPesos = t.pavimentos.filter(p => p.ativo).reduce((s, p) => s + Number(p.peso), 0)
        const nAptos = t.pavimentos.reduce((s, p) => s + p.aptos.filter(a => a.ativo).length, 0)
        const ed = editandoTorre === t.id
        return (
          <section key={t.id} className={`cartao ${t.ativo ? '' : 'inativa'}`}>
            <div className="lanc-topo">
              <h3 style={{ margin: 0 }}>{t.nome} <span className="sutil pequeno">· {t.pavimentos.length} pavimentos · {nAptos} aptos · {somaPesos.toLocaleString('pt-BR')} pavimentos tipo</span></h3>
              {edita && (ed
                ? <button type="button" className="mini" onClick={() => setEditandoTorre(null)}>Pronto</button>
                : <BotaoIcone icone={Pencil} titulo="Editar torre" aoClicar={() => setEditandoTorre(t.id)} />)}
            </div>
            {ed && (
              <div className="barra-edicao">
                <button type="button" className="mini secundario" onClick={() => renomear(t, 'da torre')}>Renomear torre</button>
                <button type="button" className="mini secundario" onClick={() => novoPavimento(t)}><Plus size={14} /> Pavimento</button>
                <button type="button" className="mini secundario" onClick={() => ativar(t, !t.ativo)}>{t.ativo ? 'Desativar torre' : 'Reativar torre'}</button>
                <button type="button" className="mini perigo" onClick={() => excluir(t, 'a torre')}>Excluir torre</button>
                <p className="pequeno sutil">Toque no andar para mudar o peso, num apto para renomear. Excluir só funciona sem lançamentos; com lançamentos, desative.</p>
              </div>
            )}
            <div className="torre">
              {t.pavimentos.map(p => (
                <div key={p.id} className={`pavimento ${p.ativo ? '' : 'inativa'}`}>
                  <button className="rotulo-pav" onClick={() => edita && mudarPeso(p)} title={edita ? 'Mudar peso' : ''} disabled={!edita}>
                    {p.nome.replace(' Pavimento', '')}{Number(p.peso) !== 1 && <small> ×{String(p.peso).replace('.', ',')}</small>}
                  </button>
                  <AptosPorAla aptos={p.aptos}
                    render={ed ? a => <button type="button" key={a.id} className={`apto ${a.ativo ? '' : 'inativa'}`} onClick={() => menuApto(a)}>{a.nome}</button> : undefined}
                    extra={ed && <BotaoIcone icone={Plus} titulo="Novo apto neste andar" tamanho={15} aoClicar={() => novoApto(p, t)} />} />
                  {ed && (
                    <div className="ajustes-pav">
                      <BotaoIcone icone={Pencil} titulo="Renomear pavimento" tamanho={15} aoClicar={() => renomear(p, 'do pavimento')} />
                      <BotaoIcone icone={p.ativo ? EyeOff : Eye} titulo={p.ativo ? 'Desativar pavimento' : 'Reativar pavimento'} tamanho={15} aoClicar={() => ativar(p, !p.ativo)} />
                      <BotaoIcone icone={Trash2} titulo="Excluir pavimento" perigo tamanho={15} aoClicar={() => excluir(p, 'o pavimento')} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )
      })}

      <section className="cartao">
        <h3>Áreas comuns</h3>
        {!areas.length && <p className="sutil pequeno">Nenhuma ainda (subsolo, térreo, lazer, fachada…).</p>}
        <div className="lista-areas">
          {areas.map(a => (
            <div key={a.id} className={`area-item ${a.ativo ? '' : 'inativa'}`}>
              <span className="apto area">{a.nome}</span>
              {a.pai_id && <small className="sutil">{nomeTorre(a.pai_id)}</small>}
              {edita && (
                <>
                  <BotaoIcone icone={Pencil} titulo="Renomear" tamanho={15} aoClicar={() => renomear(a, 'da área')} />
                  <BotaoIcone icone={a.ativo ? EyeOff : Eye} titulo={a.ativo ? 'Desativar' : 'Reativar'} tamanho={15} aoClicar={() => ativar(a, !a.ativo)} />
                  <BotaoIcone icone={Trash2} titulo="Excluir" perigo tamanho={15} aoClicar={() => excluir(a, 'a área')} />
                </>
              )}
            </div>
          ))}
        </div>
        {edita && (
          <form className="linha" onSubmit={criarArea}>
            <input value={area.nome} onChange={e => setArea({ ...area, nome: e.target.value })} placeholder="Nome da área (ex.: Subsolo 1)" required />
            <select value={area.torre} onChange={e => setArea({ ...area, torre: e.target.value })}>
              <option value="">Da obra (sem torre)</option>
              {arvore.map(t => <option key={t.id} value={t.id}>Da {t.nome}</option>)}
            </select>
            <button>Adicionar</button>
          </form>
        )}
      </section>
    </>
  )

  function menuApto(a) {
    const v = prompt(`Apto ${a.nome}: novo nome.\nDeixe vazio para excluir (ou desativar, se já tiver lançamento).`, a.nome)
    if (v == null) return
    if (!v.trim()) return excluir(a, 'o apto')
    if (v.trim() !== a.nome) executar(supabase.from('locais').update({ nome: v.trim() }).eq('id', a.id))
  }
}

// ---------------------------------------------------------------------------
// Tarefas e preços (importados do CSV gerado por scripts/importar_tabela_servicos.py)
// ---------------------------------------------------------------------------
function Tarefas({ obra }) {
  const { pode } = useAuth()
  const gestor = pode('cad_precos')
  const [tarefas, setTarefas] = useState(null)
  const [torres, setTorres] = useState([])
  const [filtro, setFiltro] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [previa, setPrevia] = useState(null)

  const carregar = () => {
    supabase.from('tarefas_com_preco').select('*').eq('obra_id', obra.id).order('disciplina').order('descricao')
      .then(({ data, error }) => { if (error) setErro(msgErro(error)); setTarefas(data ?? []) })
    supabase.from('locais').select('id,nome').eq('obra_id', obra.id).eq('tipo', 'torre')
      .then(({ data }) => setTorres(data ?? []))
  }
  useEffect(() => { carregar() }, [obra.id])

  const nomeTorre = id => torres.find(t => t.id === id)?.nome ?? 'Todas'

  async function lerArquivo(arq) {
    setErro(''); setAviso('')
    const linhas = lerCSV(await arq.text())
    const semTorre = new Set()
    const itens = linhas.map(l => {
      let torre_id = null
      if (l.torre) {
        const t = torres.find(t => t.nome.toLowerCase() === l.torre.toLowerCase())
        if (t) torre_id = t.id; else semTorre.add(l.torre)
      }
      return {
        codigo: l.codigo || null, descricao: l.descricao, disciplina: l.disciplina || 'OUTROS',
        nivel: l.nivel, torre_id, valor: paraNumero(l.valor_si), origem: `${arq.name} (linha ${l.linha})`,
      }
    }).filter(i => i.descricao && i.valor != null && NIVEIS[i.nivel])
    if (semTorre.size) {
      return setErro(`Cadastre antes as torres: ${[...semTorre].join(', ')} (os nomes precisam ser iguais aos do arquivo).`)
    }
    setPrevia({ arquivo: arq.name, itens })
  }

  async function importar() {
    setErro('')
    const vigente = prompt('Preços valem a partir de (dd/mm/aaaa):', new Date().toLocaleDateString('pt-BR'))
    if (!vigente) return
    const [d, m, a] = vigente.split('/')
    const desde = `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
    let novas = 0, precos = 0
    for (const it of previa.itens) {
      // tarefa: cria se não existir (mesma descrição + nível + torre)
      let q = supabase.from('tarefas_obra').select('id').eq('obra_id', obra.id).eq('descricao', it.descricao).eq('nivel', it.nivel)
      q = it.torre_id ? q.eq('torre_id', it.torre_id) : q.is('torre_id', null)
      let { data: existe } = await q.maybeSingle()
      if (!existe) {
        const { data, error } = await supabase.from('tarefas_obra').insert({
          obra_id: obra.id, codigo: it.codigo, descricao: it.descricao, disciplina: it.disciplina,
          nivel: it.nivel, torre_id: it.torre_id, origem: it.origem,
        }).select('id').single()
        if (error) return setErro(`${it.descricao}: ${msgErro(error)}`)
        existe = data; novas++
      }
      const { error } = await supabase.from('precos').upsert(
        { tarefa_id: existe.id, valor: it.valor, vigente_desde: desde }, { onConflict: 'tarefa_id,vigente_desde' })
      if (error) return setErro(`${it.descricao}: ${msgErro(error)}`)
      precos++
    }
    setPrevia(null)
    setAviso(`${novas} tarefas novas e ${precos} preços gravados (vigentes desde ${vigente}).`)
    carregar()
  }

  async function mudarPreco(t) {
    const v = prompt(`Novo preço de "${t.descricao}" por ${NIVEIS[t.nivel].toLowerCase()} (vale a partir de hoje):`, String(t.preco_atual ?? '').replace('.', ','))
    if (v == null) return
    const { error } = await supabase.from('precos').upsert(
      { tarefa_id: t.id, valor: paraNumero(v), vigente_desde: new Date().toISOString().slice(0, 10) },
      { onConflict: 'tarefa_id,vigente_desde' })
    if (error) return setErro(msgErro(error))
    carregar()
  }

  async function mudarNivel(t, nivel) {
    const { error } = await supabase.from('tarefas_obra').update({ nivel }).eq('id', t.id)
    if (error) return setErro(msgErro(error))
    carregar()
  }

  if (!tarefas) return <p>Carregando…</p>
  const f = filtro.toLowerCase()
  const visiveis = tarefas.filter(t => !f || `${t.codigo} ${t.descricao} ${t.disciplina}`.toLowerCase().includes(f))

  return (
    <>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="ok">{aviso}</p>}
      {gestor && !previa && (
        <div className="cartao">
          <h3>Importar tabela de preços</h3>
          <p className="sutil pequeno">CSV gerado por <code>scripts/importar_tabela_servicos.py</code> a partir da aba SERVIÇOS do orçamento (valores sem imposto).
            Se a tabela tem preço por torre, cadastre as torres antes, com o mesmo nome.</p>
          <EnviarArquivo aceitar=".csv" dica="CSV gerado a partir da aba SERVIÇOS" aoEscolher={lerArquivo} />
        </div>
      )}
      {previa && (
        <div className="cartao">
          <h3>Prévia: {previa.itens.length} tarefas de {previa.arquivo}</h3>
          <div className="tabela-rolavel">
            <table>
              <thead><tr><th>Código</th><th>Tarefa</th><th>Disc.</th><th>Nível</th><th>Torre</th><th className="num">Preço</th></tr></thead>
              <tbody>
                {previa.itens.slice(0, 300).map((i, k) => (
                  <tr key={k}><td>{i.codigo}</td><td>{i.descricao}</td><td>{i.disciplina}</td><td>{NIVEIS[i.nivel]}</td><td>{nomeTorre(i.torre_id)}</td><td className="num">{brl(i.valor)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="linha">
            <button onClick={importar}>Importar</button>
            <button className="secundario" onClick={() => setPrevia(null)}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="linha">
        <input className="busca" placeholder="Buscar por código ou descrição" value={filtro} onChange={e => setFiltro(e.target.value)} />
        <span className="sutil">{visiveis.length} de {tarefas.length}</span>
      </div>
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Código</th><th>Tarefa</th><th>Disc.</th><th>Lançada por</th><th>Torre</th><th className="num">Preço</th></tr></thead>
          <tbody>
            {visiveis.map(t => (
              <tr key={t.id} className={t.ativa ? '' : 'inativa'}>
                <td>{t.codigo}</td>
                <td>{t.descricao}</td>
                <td>{t.disciplina}</td>
                <td>
                  {gestor
                    ? <select value={t.nivel} onChange={e => mudarNivel(t, e.target.value)}>
                        {Object.entries(NIVEIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    : NIVEIS[t.nivel]}
                </td>
                <td>{nomeTorre(t.torre_id)}</td>
                <td className="num"><span className="valor-editavel">{brl(t.preco_atual)}{gestor && <BotaoIcone icone={Pencil} titulo="Mudar preço" tamanho={15} aoClicar={() => mudarPreco(t)} />}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Valor por função nesta obra (D6b/D6c): salário de referência → diária e valor-hora sem PIV
// ---------------------------------------------------------------------------
function ValorFuncao({ obra }) {
  const { pode } = useAuth()
  const gestor = pode('cad_valor_funcao')
  const [funcoes, setFuncoes] = useState([])
  const [valores, setValores] = useState([])
  const [erro, setErro] = useState('')

  const carregar = () => {
    supabase.from('funcoes').select('*').order('nome').then(({ data }) => setFuncoes(data ?? []))
    supabase.from('valor_hora_funcao').select('*').eq('obra_id', obra.id).then(({ data }) => setValores(data ?? []))
  }
  useEffect(() => { carregar() }, [obra.id])

  async function definir(f) {
    const atual = valores.find(v => v.funcao_id === f.id)
    const v = prompt(`Salário de referência de ${f.nome} na ${obra.nome} (vale a partir de hoje):`, atual ? String(atual.salario_referencia).replace('.', ',') : '')
    if (v == null) return
    const { error } = await supabase.from('obra_funcao_valor').upsert(
      { obra_id: obra.id, funcao_id: f.id, salario_referencia: paraNumero(v), vigente_desde: new Date().toISOString().slice(0, 10) },
      { onConflict: 'obra_id,funcao_id,vigente_desde' })
    if (error) return setErro(msgErro(error))
    carregar()
  }

  const producao = funcoes.filter(f => f.categoria !== 'nao_producao')
  return (
    <>
      {erro && <p className="erro">{erro}</p>}
      <p className="sutil">Usado no adicional e no retrabalho: diária = salário ÷ 22; valor-hora = salário ÷ 22 ÷ 8,8 (sem PIV).</p>
      {producao.length === 0 && <p className="sutil">Cadastre as funções na tela Colaboradores.</p>}
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Função</th><th className="num">Salário de referência</th><th className="num">Diária</th><th className="num">Valor-hora</th><th>Desde</th></tr></thead>
          <tbody>
            {producao.map(f => {
              const v = valores.find(x => x.funcao_id === f.id)
              return (
                <tr key={f.id}>
                  <td>{f.nome}</td>
                  <td className="num"><span className="valor-editavel">{v ? brl(v.salario_referencia) : <span className="sutil">—</span>}{gestor && <BotaoIcone icone={Pencil} titulo="Definir salário de referência" tamanho={15} aoClicar={() => definir(f)} />}</span></td>
                  <td className="num">{v ? brl(v.diaria) : '—'}</td>
                  <td className="num">{v ? brl(v.valor_hora) : '—'}</td>
                  <td>{v ? new Date(v.vigente_desde + 'T12:00').toLocaleDateString('pt-BR') : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

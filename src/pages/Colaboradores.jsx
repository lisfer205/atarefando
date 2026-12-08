import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, Pencil, Plus, Trash2, X } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, lerCSV, lerTexto, paraNumero, dataISO } from '../lib/util'
import { todas } from '../lib/lancamento'
import { ArquivoEscolhido, BotaoIcone, Chave, EnviarArquivo, Janela } from '../components/ui'

const CATEGORIAS = { oficial: 'Oficial', meio_oficial: 'Meio oficial', ajudante: 'Ajudante', nao_producao: 'Não produção (só folha)' }
const CC_SURYA = '951'
const cargoChave = c => (c || '').trim().toUpperCase()

// Aceita o CSV "Colaboradores Ativos" do LG ou o modelo simples matricula;nome;cargo;salario;admissao
function normalizar(linhas) {
  const lg = linhas.length && 'colaborador' in linhas[0] && 'cargo' in linhas[0]
  return linhas.map(l => lg ? {
    matricula: l['matrícula'] || l['matricula'], nome: l['colaborador'], cargo: l['cargo'],
    salario: paraNumero(l['salário'] ?? l['salario']), admissao: dataISO(l['data admissão'] ?? l['data admissao']),
    centro_custo: l['código centro de custo'] ?? l['codigo centro de custo'] ?? '',
  } : {
    matricula: l.matricula, nome: l.nome, cargo: l.cargo ?? l.funcao, salario: paraNumero(l.salario),
    admissao: dataISO(l.admissao) ?? (l.admissao || null), centro_custo: l.centro_custo || CC_SURYA,
  }).filter(l => l.nome)
}

export default function Colaboradores() {
  const { pode } = useAuth()
  const podeColab = pode('cad_colaboradores'), podeFuncoes = pode('cad_funcoes')
  const [aba, setAba] = useState(podeColab ? 'colaboradores' : 'funcoes')
  const [funcoes, setFuncoes] = useState([])
  const [dePara, setDePara] = useState([])
  const [colabs, setColabs] = useState(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  const carregar = async () => {
    try {
      const [f, d, c, s] = await Promise.all([
        supabase.from('funcoes_uso').select('*').order('nome').then(r => r.data ?? []),
        supabase.from('cargos_lg').select('*').order('cargo').then(r => r.data ?? []),
        todas(() => supabase.from('colaboradores').select('*').order('nome').order('id')),
        podeColab ? todas(() => supabase.from('salarios').select('*').order('vigente_desde', { ascending: false }).order('id')) : [],
      ])
      setFuncoes(f); setDePara(d)
      setColabs(c.map(x => ({ ...x, salario: s.find(y => y.colaborador_id === x.id) })))
    } catch (e) { setErro(msgErro(e)) }
  }
  useEffect(() => { carregar() }, [])

  const pendentes = (colabs ?? []).filter(c => c.ativo && !c.funcao_id).length

  return (
    <>
      <h2>Colaboradores</h2>
      <div className="segmentos abas-seg">
        {podeColab && <button type="button" className={aba === 'colaboradores' ? 'ligado' : ''} onClick={() => setAba('colaboradores')}>
          Colaboradores{pendentes ? <span className="contador">{pendentes}</span> : null}</button>}
        {podeFuncoes && <button type="button" className={aba === 'funcoes' ? 'ligado' : ''} onClick={() => setAba('funcoes')}>Funções operacionais</button>}
        {podeFuncoes && <button type="button" className={aba === 'depara' ? 'ligado' : ''} onClick={() => setAba('depara')}>Cargos do LG</button>}
      </div>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="ok">{aviso}</p>}
      {!colabs ? <p>Carregando…</p> : (
        <>
          {aba === 'colaboradores' && <ListaColaboradores colabs={colabs} funcoes={funcoes} dePara={dePara} recarregar={carregar}
            setErro={setErro} setAviso={setAviso} podeFuncoes={podeFuncoes} />}
          {aba === 'funcoes' && <Funcoes funcoes={funcoes} recarregar={carregar} setErro={setErro} />}
          {aba === 'depara' && <DePara dePara={dePara} funcoes={funcoes} colabs={colabs} recarregar={carregar} setErro={setErro} />}
        </>
      )}
    </>
  )
}

// --------------------------------------------------------------------------------------------
// Lista, cadastro manual e importação do LG
// --------------------------------------------------------------------------------------------
function ListaColaboradores({ colabs, funcoes, dePara, recarregar, setErro, setAviso, podeFuncoes }) {
  const [filtro, setFiltro] = useState('')
  const [soPendentes, setSoPendentes] = useState(false)
  const [verInativos, setVerInativos] = useState(false)
  const [novo, setNovo] = useState(null)
  const [importacao, setImportacao] = useState(null)

  async function mudarSalario(c) {
    const v = prompt(`Salário de ${c.nome} (vale a partir de hoje):`, c.salario ? String(c.salario.valor).replace('.', ',') : '')
    if (v == null) return
    const { error } = await supabase.from('salarios').upsert(
      { colaborador_id: c.id, valor: paraNumero(v), vigente_desde: new Date().toISOString().slice(0, 10) },
      { onConflict: 'colaborador_id,vigente_desde' })
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  async function mudar(c, campos) {
    const { error } = await supabase.from('colaboradores').update(campos).eq('id', c.id)
    if (error) return setErro(msgErro(error))
    recarregar()
  }

  const f = filtro.toLowerCase()
  const visiveis = colabs.filter(c => (verInativos || c.ativo) && (!soPendentes || !c.funcao_id) &&
    (!f || `${c.matricula} ${c.nome} ${c.cargo_lg ?? ''} ${funcoes.find(x => x.id === c.funcao_id)?.nome ?? ''}`.toLowerCase().includes(f)))
  const pendentes = colabs.filter(c => c.ativo && !c.funcao_id).length

  return (
    <>
      <div className="duas-colunas">
        <div className="cartao">
          <h3>Importar do LG</h3>
          {!importacao ? (
            <>
              <p className="sutil pequeno">CSV <b>Colaboradores Ativos</b> do LG. Atualiza quem já existe pela matrícula; quem é novo vem com a função operacional sugerida pelos <b>Cargos do LG</b>.</p>
              <EnviarArquivo aceitar=".csv,.CSV" dica="CSV Colaboradores Ativos do LG" aoEscolher={async arq => {
                setErro(''); setAviso('')
                const linhas = normalizar(lerCSV(await lerTexto(arq)))
                if (!linhas.length) return setErro('Não encontrei colaboradores no arquivo. Use o CSV "Colaboradores Ativos" do LG.')
                setImportacao({ arquivo: arq.name, linhas })
              }} />
            </>
          ) : (
            <Importacao importacao={importacao} fechar={() => setImportacao(null)} colabs={colabs} funcoes={funcoes} dePara={dePara}
              podeFuncoes={podeFuncoes} aoTerminar={msg => { setImportacao(null); setAviso(msg); recarregar() }} setErro={setErro} />
          )}
        </div>
        <div className="cartao">
          <h3>Cadastrar à mão</h3>
          <p className="sutil pequeno">Para quem ainda não está no LG. Escolha a função operacional, a que aparece no lançamento.</p>
          <button type="button" onClick={() => setNovo({ matricula: '', nome: '', funcao_id: '', centro_custo: CC_SURYA, admissao: '', salario: '' })}>
            <Plus size={16} /> Novo colaborador
          </button>
        </div>
      </div>

      {pendentes > 0 && (
        <p className="aviso">{pendentes} colaborador(es) ativo(s) sem função operacional: não aparecem para lançar.{' '}
          <button type="button" className="mini secundario" onClick={() => setSoPendentes(true)}>Ver</button></p>
      )}
      <div className="linha">
        <input className="busca" placeholder="Buscar por nome, matrícula, cargo ou função" value={filtro} onChange={e => setFiltro(e.target.value)} />
        <label className="check"><input type="checkbox" checked={soPendentes} onChange={e => setSoPendentes(e.target.checked)} /> Só sem função</label>
        <label className="check"><input type="checkbox" checked={verInativos} onChange={e => setVerInativos(e.target.checked)} /> Mostrar inativos</label>
        <span className="sutil">{visiveis.length} de {colabs.length}</span>
      </div>
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Matrícula</th><th>Nome</th><th>Cargo no LG</th><th>Função operacional</th><th>CC</th><th className="num">Salário</th><th>Situação</th></tr></thead>
          <tbody>
            {visiveis.map(c => (
              <tr key={c.id} className={c.ativo ? '' : 'inativa'}>
                <td>{c.matricula}</td>
                <td>{c.nome}</td>
                <td className="sutil pequeno">{c.cargo_lg ?? '—'}</td>
                <td>
                  <select value={c.funcao_id ?? ''} onChange={e => mudar(c, { funcao_id: e.target.value ? +e.target.value : null })}
                    className={c.funcao_id ? '' : 'pendente'}>
                    <option value="">— definir —</option>
                    {funcoes.map(fn => <option key={fn.id} value={fn.id}>{fn.nome}</option>)}
                  </select>
                </td>
                <td>{c.centro_custo}</td>
                <td className="num"><span className="valor-editavel">{c.salario ? brl(c.salario.valor) : <span className="sutil">—</span>}<BotaoIcone icone={Pencil} titulo="Mudar salário" tamanho={15} aoClicar={() => mudarSalario(c)} /></span></td>
                <td><Chave ligado={c.ativo} aoMudar={v => mudar(c, { ativo: v })} rotulo="Ativo" rotuloDesligado="Inativo" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {novo && <NovoColaborador novo={novo} setNovo={setNovo} funcoes={funcoes} setErro={setErro}
        aoSalvar={nome => { setNovo(null); setAviso(`${nome} cadastrado.`); recarregar() }} />}
    </>
  )
}

function NovoColaborador({ novo, setNovo, funcoes, aoSalvar, setErro }) {
  const [erro, setErroLocal] = useState('')
  async function salvar(e) {
    e.preventDefault()
    setErroLocal(''); setErro('')
    const { data, error } = await supabase.from('colaboradores').insert({
      matricula: novo.matricula.trim() || null, nome: novo.nome.trim().toUpperCase(), funcao_id: +novo.funcao_id,
      centro_custo: novo.centro_custo.trim() || null, admissao: novo.admissao || null,
    }).select('id').single()
    if (error) return setErroLocal(/duplicate/i.test(error.message) ? 'Já existe colaborador com essa matrícula.' : msgErro(error))
    const sal = paraNumero(novo.salario)
    if (sal > 0) {
      const { error: e2 } = await supabase.from('salarios').insert({ colaborador_id: data.id, valor: sal, vigente_desde: novo.admissao || new Date().toISOString().slice(0, 10) })
      if (e2) return setErroLocal(msgErro(e2))
    }
    aoSalvar(novo.nome.trim())
  }
  const producao = funcoes.filter(f => f.categoria !== 'nao_producao')
  const outras = funcoes.filter(f => f.categoria === 'nao_producao')
  return (
    <Janela titulo="Novo colaborador" aoFechar={() => setNovo(null)}>
      <form onSubmit={salvar}>
        <label>Nome completo<input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Como está no LG" required autoFocus /></label>
        <label>Função operacional
          <select value={novo.funcao_id} onChange={e => setNovo({ ...novo, funcao_id: e.target.value })} required>
            <option value="">Escolha…</option>
            <optgroup label="Produção">{producao.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</optgroup>
            {outras.length > 0 && <optgroup label="Só folha">{outras.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</optgroup>}
          </select>
        </label>
        <div className="linha">
          <label>Matrícula (opcional)<input value={novo.matricula} onChange={e => setNovo({ ...novo, matricula: e.target.value })} inputMode="numeric" placeholder="Número do LG" /></label>
          <label>Centro de custo<input value={novo.centro_custo} onChange={e => setNovo({ ...novo, centro_custo: e.target.value })} placeholder="Ex.: 951" /></label>
        </div>
        <div className="linha">
          <label>Admissão<input type="date" value={novo.admissao} onChange={e => setNovo({ ...novo, admissao: e.target.value })} /></label>
          <label>Salário (opcional)<input value={novo.salario} onChange={e => setNovo({ ...novo, salario: e.target.value })} inputMode="decimal" placeholder="Ex.: 3.500,00" /></label>
        </div>
        {erro && <p className="erro">{erro}</p>}
        <button>Cadastrar</button>
      </form>
    </Janela>
  )
}

function Importacao({ importacao, fechar, colabs, funcoes, dePara, podeFuncoes, aoTerminar, setErro }) {
  const [soSurya, setSoSurya] = useState(true)
  const [inativarAusentes, setInativarAusentes] = useState(true)
  const [escolhas, setEscolhas] = useState({})   // matrícula (ou nome) → funcao_id dos novos
  const [salvando, setSalvando] = useState(false)

  const sugestao = cargo => dePara.find(d => d.cargo === cargoChave(cargo))?.funcao_id ?? ''
  const analise = useMemo(() => {
    const linhas = soSurya ? importacao.linhas.filter(l => l.centro_custo === CC_SURYA) : importacao.linhas
    const porMatricula = new Map(colabs.filter(c => c.matricula).map(c => [c.matricula, c]))
    const novos = linhas.filter(l => !l.matricula || !porMatricula.has(l.matricula))
    const existentes = linhas.filter(l => l.matricula && porMatricula.has(l.matricula))
    const matriculas = new Set(linhas.map(l => l.matricula))
    const ausentes = colabs.filter(c => c.ativo && c.centro_custo === CC_SURYA && c.matricula && !matriculas.has(c.matricula))
    return { linhas, novos, existentes, ausentes, comSalario: linhas.filter(l => l.salario > 0).length }
  }, [importacao, soSurya, colabs])
  const funcaoDe = l => escolhas[l.matricula ?? l.nome] ?? sugestao(l.cargo)
  const semFuncao = analise.novos.filter(l => !funcaoDe(l)).length

  async function importar() {
    setSalvando(true); setErro('')
    try {
      const comum = l => ({ nome: l.nome, cargo_lg: l.cargo || null, centro_custo: l.centro_custo || null, admissao: l.admissao, ativo: true })
      // quem já existe: atualiza tudo, menos a função operacional
      if (analise.existentes.length) {
        const { error } = await supabase.from('colaboradores').upsert(analise.existentes.map(l => ({ matricula: l.matricula, ...comum(l) })), { onConflict: 'matricula' })
        if (error) throw error
      }
      // novos: com a função escolhida (ou pendente)
      if (analise.novos.length) {
        const { error } = await supabase.from('colaboradores').insert(analise.novos.map(l => ({ matricula: l.matricula || null, ...comum(l), funcao_id: funcaoDe(l) ? +funcaoDe(l) : null })))
        if (error) throw error
      }
      // o de-para aprende os cargos novos com a primeira escolha
      if (podeFuncoes) {
        const aprender = new Map()
        for (const l of analise.novos) {
          const k = cargoChave(l.cargo)
          if (k && !dePara.some(d => d.cargo === k) && !aprender.has(k)) aprender.set(k, funcaoDe(l) ? +funcaoDe(l) : null)
        }
        if (aprender.size) {
          const { error } = await supabase.from('cargos_lg').insert([...aprender].map(([cargo, funcao_id]) => ({ cargo, funcao_id })))
          if (error) throw error
        }
      }
      // salários (o LG costuma vir zerado: só grava os preenchidos)
      const gravados = await todas(() => supabase.from('colaboradores').select('id,matricula').order('id'))
      const hoje = new Date().toISOString().slice(0, 10)
      const salarios = analise.linhas.filter(l => l.salario > 0 && l.matricula).map(l => ({
        colaborador_id: gravados.find(g => g.matricula === l.matricula)?.id, valor: l.salario, vigente_desde: hoje,
      })).filter(s => s.colaborador_id)
      if (salarios.length) {
        const { error } = await supabase.from('salarios').upsert(salarios, { onConflict: 'colaborador_id,vigente_desde' })
        if (error) throw error
      }
      let inativados = 0
      if (inativarAusentes && analise.ausentes.length) {
        const { error } = await supabase.from('colaboradores').update({ ativo: false }).in('id', analise.ausentes.map(a => a.id))
        if (error) throw error
        inativados = analise.ausentes.length
      }
      aoTerminar(`${analise.existentes.length} atualizados, ${analise.novos.length} novos${semFuncao ? ` (${semFuncao} sem função operacional)` : ''}, ${salarios.length} salários${inativados ? `, ${inativados} inativados` : ''}.`)
    } catch (e) {
      setErro(msgErro(e))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <>
      <ArquivoEscolhido nome={`${importacao.arquivo}: ${importacao.linhas.length} pessoas`} aoTirar={fechar} />
      <label className="check pequeno"><input type="checkbox" checked={soSurya} onChange={e => setSoSurya(e.target.checked)} />
        Só o CC {CC_SURYA} (Surya Instal): {importacao.linhas.filter(l => l.centro_custo === CC_SURYA).length} pessoas</label>
      {analise.ausentes.length > 0 && (
        <label className="check pequeno"><input type="checkbox" checked={inativarAusentes} onChange={e => setInativarAusentes(e.target.checked)} />
          Inativar {analise.ausentes.length} do CC {CC_SURYA} que não estão no arquivo ({analise.ausentes.map(a => a.nome.split(' ')[0]).join(', ')})</label>
      )}
      <p className="pequeno">{analise.existentes.length} já cadastrados (atualiza nome, cargo e CC; a função operacional fica como está) · <b>{analise.novos.length} novos</b></p>
      {analise.novos.length > 0 && (
        <div className="painel">
          <p className="pequeno"><b>Confira a função operacional de quem é novo</b> (sugerida pelo cargo do LG):</p>
          <div className="tabela-rolavel" style={{ maxHeight: 300 }}>
            <table>
              <tbody>
                {analise.novos.map(l => (
                  <tr key={l.matricula ?? l.nome}>
                    <td>{l.nome}<br /><small className="sutil">{l.cargo}</small></td>
                    <td>
                      <select value={funcaoDe(l)} className={funcaoDe(l) ? '' : 'pendente'}
                        onChange={e => setEscolhas({ ...escolhas, [l.matricula ?? l.nome]: e.target.value })}>
                        <option value="">— definir depois —</option>
                        {funcoes.map(fn => <option key={fn.id} value={fn.id}>{fn.nome}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {analise.comSalario === 0 && <p className="pequeno sutil">O LG exportou o salário zerado. Os salários ficam como estão.</p>}
      <div className="linha">
        <button onClick={importar} disabled={!analise.linhas.length || salvando}>{salvando ? 'Importando…' : `Importar ${analise.linhas.length}`}</button>
        <button className="secundario" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}

// --------------------------------------------------------------------------------------------
// De-para: cargo do LG → função operacional sugerida
// --------------------------------------------------------------------------------------------
function DePara({ dePara, funcoes, colabs, recarregar, setErro }) {
  const [novo, setNovo] = useState({ cargo: '', funcao_id: '' })
  const qtd = cargo => colabs.filter(c => c.ativo && cargoChave(c.cargo_lg) === cargo).length

  async function mudar(cargo, funcao_id) {
    const { error } = await supabase.from('cargos_lg').update({ funcao_id: funcao_id ? +funcao_id : null }).eq('cargo', cargo)
    if (error) return setErro(msgErro(error))
    recarregar()
  }
  async function excluir(cargo) {
    const { error } = await supabase.from('cargos_lg').delete().eq('cargo', cargo)
    if (error) return setErro(msgErro(error))
    recarregar()
  }
  async function criar(e) {
    e.preventDefault()
    const { error } = await supabase.from('cargos_lg').insert({ cargo: cargoChave(novo.cargo), funcao_id: novo.funcao_id ? +novo.funcao_id : null })
    if (error) return setErro(msgErro(error))
    setNovo({ cargo: '', funcao_id: '' }); recarregar()
  }

  return (
    <div className="cartao">
      <h3>Cargos do LG → função operacional sugerida</h3>
      <p className="sutil pequeno">Na importação, quem é novo vem com esta sugestão e você confere pessoa a pessoa (um Servente pode ser Ajudante Eletricista ou Ajudante Encanador). Mudar aqui não altera quem já está cadastrado.</p>
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Cargo no LG</th><th>Função operacional sugerida</th><th className="num">Ativos com o cargo</th><th></th></tr></thead>
          <tbody>
            {dePara.map(d => (
              <tr key={d.cargo}>
                <td>{d.cargo}</td>
                <td>
                  <select value={d.funcao_id ?? ''} onChange={e => mudar(d.cargo, e.target.value)}>
                    <option value="">— sem sugestão —</option>
                    {funcoes.map(fn => <option key={fn.id} value={fn.id}>{fn.nome}</option>)}
                  </select>
                </td>
                <td className="num">{qtd(d.cargo)}</td>
                <td><BotaoIcone icone={Trash2} titulo="Excluir" perigo aoClicar={() => excluir(d.cargo)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="linha" onSubmit={criar}>
        <input value={novo.cargo} onChange={e => setNovo({ ...novo, cargo: e.target.value })} placeholder="Cargo como vem do LG" required />
        <select value={novo.funcao_id} onChange={e => setNovo({ ...novo, funcao_id: e.target.value })}>
          <option value="">— sem sugestão —</option>
          {funcoes.map(fn => <option key={fn.id} value={fn.id}>{fn.nome}</option>)}
        </select>
        <button>Adicionar</button>
      </form>
    </div>
  )
}

// --------------------------------------------------------------------------------------------
// Funções operacionais: criar, editar (com confirmação se já usada), substituir e excluir (só sem uso)
// --------------------------------------------------------------------------------------------
function Funcoes({ funcoes, recarregar, setErro }) {
  const vazio = { nome: '', categoria: 'oficial', grupo_divisao: 'oficial' }
  const [nova, setNova] = useState(vazio)
  const [editando, setEditando] = useState(null)
  const [substituindo, setSubstituindo] = useState(null)

  const usos = fn => fn.colaboradores + fn.valores_obra
  const descreverUso = fn => [
    fn.colaboradores && `${fn.colaboradores} colaborador(es)`,
    fn.valores_obra && `${fn.valores_obra} valor(es) por obra`,
  ].filter(Boolean).join(' e ')
  const divisao = fn => fn.categoria === 'nao_producao' ? '—'
    : fn.categoria === 'ajudante' || fn.grupo_divisao === 'ajudante' ? 'Ajudantes (40%)' : 'Oficiais (60%)'

  async function criar(e) {
    e.preventDefault()
    setErro('')
    const { error } = await supabase.from('funcoes').insert({ ...nova, nome: nova.nome.trim() })
    if (error) return setErro(msgErro(error))
    setNova(vazio)
    recarregar()
  }

  async function salvar() {
    const fn = funcoes.find(f => f.id === editando.id)
    if (usos(fn) && !confirm(`"${fn.nome}" já é usada por ${descreverUso(fn)}.\n\nA alteração vale para todos eles. Continuar?`)) return
    const { error } = await supabase.from('funcoes').update({
      nome: editando.nome.trim(), categoria: editando.categoria,
      grupo_divisao: editando.categoria === 'ajudante' ? 'ajudante' : editando.grupo_divisao,
    }).eq('id', editando.id)
    if (error) return setErro(msgErro(error))
    setEditando(null)
    recarregar()
  }

  async function excluir(fn) {
    if (!confirm(`Excluir a função "${fn.nome}"?`)) return
    const { error } = await supabase.from('funcoes').delete().eq('id', fn.id)
    if (error) return setErro(/foreign key/i.test(error.message) ? `"${fn.nome}" está em uso e não pode ser excluída.` : msgErro(error))
    recarregar()
  }

  async function substituir() {
    const de = funcoes.find(f => f.id === substituindo.de), para = funcoes.find(f => f.id === +substituindo.para)
    if (!para) return
    if (!confirm(`Trocar "${de.nome}" por "${para.nome}" em ${descreverUso(de)} e apagar "${de.nome}"?\n\nIsso não pode ser desfeito.`)) return
    const { error } = await supabase.rpc('substituir_funcao', { p_de: de.id, p_para: para.id })
    if (error) return setErro(msgErro(error))
    setSubstituindo(null)
    recarregar()
  }

  return (
    <div className="cartao">
      <h3>Funções operacionais</h3>
      <p className="sutil pequeno">Os nomes usados na obra (Ajudante Eletricista, Meio Oficial Encanador…). É a função que aparece no lançamento e define a divisão 60/40, o valor-hora e os resumos.</p>
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Função</th><th>Categoria</th><th>Divisão 60/40</th><th>Uso</th><th></th></tr></thead>
          <tbody>
            {funcoes.map(fn => editando?.id === fn.id ? (
              <tr key={fn.id}>
                <td><input value={editando.nome} onChange={e => setEditando({ ...editando, nome: e.target.value })} /></td>
                <td>
                  <select value={editando.categoria} onChange={e => setEditando({ ...editando, categoria: e.target.value })}>
                    {Object.entries(CATEGORIAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td>
                  {editando.categoria === 'nao_producao' || editando.categoria === 'ajudante' ? '—' : (
                    <select value={editando.grupo_divisao} onChange={e => setEditando({ ...editando, grupo_divisao: e.target.value })}>
                      <option value="oficial">Oficiais (60%)</option>
                      <option value="ajudante">Ajudantes (40%)</option>
                    </select>
                  )}
                </td>
                <td className="sutil pequeno">{descreverUso(fn) || 'sem uso'}</td>
                <td className="acoes">
                  <button className="mini" onClick={salvar}>Salvar</button>
                  <BotaoIcone icone={X} titulo="Cancelar" aoClicar={() => setEditando(null)} />
                </td>
              </tr>
            ) : (
              <tr key={fn.id}>
                <td>{fn.nome}</td>
                <td>{CATEGORIAS[fn.categoria]}</td>
                <td>{divisao(fn)}</td>
                <td className="sutil pequeno">{usos(fn) ? descreverUso(fn) : 'sem uso'}</td>
                <td className="acoes">
                  <BotaoIcone icone={Pencil} titulo="Editar" aoClicar={() => setEditando({ id: fn.id, nome: fn.nome, categoria: fn.categoria, grupo_divisao: fn.grupo_divisao })} />
                  {usos(fn)
                    ? <BotaoIcone icone={ArrowLeftRight} titulo="Substituir por outra (em uso: não pode ser excluída)" aoClicar={() => setSubstituindo({ de: fn.id, para: '' })} />
                    : <BotaoIcone icone={Trash2} titulo="Excluir" perigo aoClicar={() => excluir(fn)} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {substituindo && (
        <div className="painel">
          <p className="pequeno">
            Trocar <b>{funcoes.find(f => f.id === substituindo.de)?.nome}</b> por outra função em todos os colaboradores, valores por
            obra e cargos do LG. Depois a função antiga é apagada.
          </p>
          <div className="linha">
            <select value={substituindo.para} onChange={e => setSubstituindo({ ...substituindo, para: e.target.value })}>
              <option value="">Escolha a função…</option>
              {funcoes.filter(f => f.id !== substituindo.de).map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
            <button onClick={substituir} disabled={!substituindo.para}>Substituir</button>
            <button className="secundario" onClick={() => setSubstituindo(null)}>Cancelar</button>
          </div>
        </div>
      )}

      <form className="linha" onSubmit={criar}>
        <input placeholder="Nome da função operacional" value={nova.nome} onChange={e => setNova({ ...nova, nome: e.target.value })} required />
        <select value={nova.categoria} onChange={e => setNova({ ...nova, categoria: e.target.value, grupo_divisao: e.target.value === 'ajudante' ? 'ajudante' : 'oficial' })}>
          {Object.entries(CATEGORIAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button>Adicionar</button>
      </form>
    </div>
  )
}

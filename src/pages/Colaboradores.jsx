import { useEffect, useMemo, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { brl, lerCSV, lerTexto, paraNumero, dataISO } from '../lib/util'
import { ArrowLeftRight, Pencil, Trash2, X } from 'lucide-react'
import { BotaoIcone, Chave, EnviarArquivo } from '../components/ui'

const CATEGORIAS = { oficial: 'Oficial', meio_oficial: 'Meio oficial', ajudante: 'Ajudante', nao_producao: 'Não produção (só folha)' }
const CC_SURYA = '951'

// Sugere a categoria a partir do cargo do LG (o gestor revisa antes de importar)
function sugerirCategoria(cargo) {
  const c = (cargo || '').toUpperCase()
  if (/MEIO.?OFICIAL/.test(c)) return 'meio_oficial'
  if (/SERVENTE|AJUDANTE|AUXILIAR DE (ELETR|ENCAN|HIDR|INSTAL)/.test(c)) return 'ajudante'
  if (/ENGENHEIR|ENCARREGAD|ADMINISTRATIV|ESTAGI|T[ÉE]CNICO|SUPERVIS|COORDENAD|ANALISTA|GERENTE|ASSISTENTE|ALMOXARIF|APONTADOR|MOTORISTA/.test(c)) return 'nao_producao'
  return 'oficial'
}

// Aceita o CSV "Colaboradores Ativos" do LG ou o modelo simples matricula;nome;funcao;salario;admissao
function normalizar(linhas) {
  const lg = linhas.length && 'colaborador' in linhas[0] && 'cargo' in linhas[0]
  return linhas.map(l => lg ? {
    matricula: l['matrícula'] || l['matricula'], nome: l['colaborador'], cargo: l['cargo'],
    salario: paraNumero(l['salário'] ?? l['salario']), admissao: dataISO(l['data admissão'] ?? l['data admissao']),
    centro_custo: l['código centro de custo'] ?? l['codigo centro de custo'] ?? '',
  } : {
    matricula: l.matricula, nome: l.nome, cargo: l.funcao, salario: paraNumero(l.salario),
    admissao: dataISO(l.admissao) ?? (l.admissao || null), centro_custo: l.centro_custo || CC_SURYA,
  }).filter(l => l.nome)
}

export default function Colaboradores() {
  const [funcoes, setFuncoes] = useState([])
  const [colabs, setColabs] = useState(null)
  const [filtro, setFiltro] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [importacao, setImportacao] = useState(null)

  const carregar = async () => {
    const [{ data: f }, { data: c, error }, { data: s }] = await Promise.all([
      supabase.from('funcoes_uso').select('*').order('nome'),
      supabase.from('colaboradores').select('*').order('nome'),
      supabase.from('salarios').select('*').order('vigente_desde', { ascending: false }),
    ])
    if (error) setErro(msgErro(error))
    setFuncoes(f ?? [])
    setColabs((c ?? []).map(x => ({ ...x, salario: s?.find(y => y.colaborador_id === x.id) })))
  }
  useEffect(() => { carregar() }, [])

  // ------------------------------------------------------------------ importação
  async function abrirArquivo(arq) {
    setErro(''); setAviso('')
    const linhas = normalizar(lerCSV(await lerTexto(arq)))
    if (!linhas.length) return setErro('Não encontrei colaboradores no arquivo. Use o CSV "Colaboradores Ativos" do LG.')
    setImportacao({ arquivo: arq.name, linhas, soSurya: true, inativarAusentes: true, categorias: {} })
  }

  const doArquivo = useMemo(() => {
    if (!importacao) return null
    const linhas = importacao.soSurya ? importacao.linhas.filter(l => l.centro_custo === CC_SURYA) : importacao.linhas
    const cargos = [...new Set(linhas.map(l => l.cargo).filter(Boolean))]
    const novos = cargos.filter(c => !funcoes.some(f => f.nome.toLowerCase() === c.toLowerCase()))
    const matriculas = new Set(linhas.map(l => l.matricula))
    const ausentes = (colabs ?? []).filter(c => c.ativo && c.centro_custo === CC_SURYA && c.matricula && !matriculas.has(c.matricula))
    const comSalario = linhas.filter(l => l.salario > 0).length
    return { linhas, novos, ausentes, comSalario }
  }, [importacao, funcoes, colabs])

  async function importar() {
    setErro('')
    const { linhas, novos, ausentes } = doArquivo
    // 1. funções novas
    if (novos.length) {
      const { error } = await supabase.from('funcoes').insert(novos.map(nome => {
        const categoria = importacao.categorias[nome] ?? sugerirCategoria(nome)
        return { nome, categoria, grupo_divisao: categoria === 'ajudante' ? 'ajudante' : 'oficial' }
      }))
      if (error) return setErro(`Funções: ${msgErro(error)}`)
    }
    const { data: todas } = await supabase.from('funcoes').select('id,nome')
    const idFuncao = nome => todas.find(f => f.nome.toLowerCase() === (nome || '').toLowerCase())?.id ?? null

    // 2. colaboradores (atualiza pela matrícula)
    const { data: gravados, error } = await supabase.from('colaboradores').upsert(linhas.map(l => ({
      matricula: l.matricula || null, nome: l.nome, funcao_id: idFuncao(l.cargo), cargo_lg: l.cargo || null,
      centro_custo: l.centro_custo || null, admissao: l.admissao, ativo: true,
    })), { onConflict: 'matricula' }).select('id,matricula')
    if (error) return setErro(`Colaboradores: ${msgErro(error)}`)

    // 3. salários (o LG costuma vir zerado: só grava os que vierem preenchidos)
    const hoje = new Date().toISOString().slice(0, 10)
    const salarios = linhas.filter(l => l.salario > 0).map(l => ({
      colaborador_id: gravados.find(g => g.matricula === l.matricula)?.id, valor: l.salario, vigente_desde: hoje,
    })).filter(s => s.colaborador_id)
    if (salarios.length) {
      const { error: e2 } = await supabase.from('salarios').upsert(salarios, { onConflict: 'colaborador_id,vigente_desde' })
      if (e2) return setErro(`Salários: ${msgErro(e2)}`)
    }

    // 4. quem saiu
    let inativados = 0
    if (importacao.inativarAusentes && ausentes.length) {
      const { error: e3 } = await supabase.from('colaboradores').update({ ativo: false }).in('id', ausentes.map(a => a.id))
      if (e3) return setErro(`Inativar: ${msgErro(e3)}`)
      inativados = ausentes.length
    }

    setImportacao(null)
    setAviso(`${gravados.length} colaboradores importados/atualizados, ${novos.length} funções novas, ${salarios.length} salários` +
      `${inativados ? `, ${inativados} inativados` : ''}.`)
    carregar()
  }

  // ------------------------------------------------------------------ colaboradores
  async function mudarSalario(c) {
    const v = prompt(`Salário de ${c.nome} (vale a partir de hoje):`, c.salario ? String(c.salario.valor).replace('.', ',') : '')
    if (v == null) return
    const { error } = await supabase.from('salarios').upsert(
      { colaborador_id: c.id, valor: paraNumero(v), vigente_desde: new Date().toISOString().slice(0, 10) },
      { onConflict: 'colaborador_id,vigente_desde' })
    if (error) return setErro(msgErro(error))
    carregar()
  }

  async function mudar(c, campos) {
    const { error } = await supabase.from('colaboradores').update(campos).eq('id', c.id)
    if (error) return setErro(msgErro(error))
    carregar()
  }

  if (!colabs) return <p>Carregando…</p>
  const f = filtro.toLowerCase()
  const visiveis = colabs.filter(c => !f || `${c.matricula} ${c.nome} ${c.cargo_lg ?? ''}`.toLowerCase().includes(f))
  const marcar = { flexDirection: 'row', alignItems: 'center' }

  return (
    <>
      <h2>Colaboradores</h2>
      {erro && <p className="erro">{erro}</p>}
      {aviso && <p className="ok">{aviso}</p>}

      <div className="duas-colunas">
        <Funcoes funcoes={funcoes} recarregar={carregar} setErro={setErro} />

        <div className="cartao">
          <h3>Importar do LG</h3>
          {!importacao ? (
            <>
              <p className="sutil pequeno">Use o CSV <b>Colaboradores Ativos</b> do LG (o mesmo do RPA). Atualiza quem já existe pela matrícula.</p>
              <EnviarArquivo aceitar=".csv,.CSV" dica="CSV Colaboradores Ativos do LG" aoEscolher={abrirArquivo} />
            </>
          ) : (
            <>
              <p className="pequeno"><b>{importacao.arquivo}</b>: {importacao.linhas.length} colaboradores no arquivo.</p>
              <label className="pequeno" style={marcar}>
                <input type="checkbox" checked={importacao.soSurya} onChange={e => setImportacao({ ...importacao, soSurya: e.target.checked })} style={{ minHeight: 0 }} />
                Só o CC {CC_SURYA} (Surya Instal): {importacao.linhas.filter(l => l.centro_custo === CC_SURYA).length} pessoas
              </label>
              {doArquivo.ausentes.length > 0 && (
                <label className="pequeno" style={marcar}>
                  <input type="checkbox" checked={importacao.inativarAusentes} onChange={e => setImportacao({ ...importacao, inativarAusentes: e.target.checked })} style={{ minHeight: 0 }} />
                  Inativar {doArquivo.ausentes.length} do CC {CC_SURYA} que não estão no arquivo ({doArquivo.ausentes.map(a => a.nome.split(' ')[0]).join(', ')})
                </label>
              )}
              {doArquivo.novos.length > 0 && (
                <div className="painel">
                  <p className="pequeno"><b>Cargos que ainda não são funções</b> — confira a categoria antes de importar:</p>
                  <table>
                    <tbody>
                      {doArquivo.novos.map(cargo => (
                        <tr key={cargo}>
                          <td>{cargo}</td>
                          <td>
                            <select value={importacao.categorias[cargo] ?? sugerirCategoria(cargo)}
                              onChange={e => setImportacao({ ...importacao, categorias: { ...importacao.categorias, [cargo]: e.target.value } })}>
                              {Object.entries(CATEGORIAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {doArquivo.comSalario === 0 && (
                <p className="pequeno sutil">O LG exportou o salário zerado. Os salários ficam como estão; preencha na lista abaixo.</p>
              )}
              <div className="linha">
                <button onClick={importar} disabled={!doArquivo.linhas.length}>Importar {doArquivo.linhas.length}</button>
                <button className="secundario" onClick={() => setImportacao(null)}>Cancelar</button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="linha">
        <input className="busca" placeholder="Buscar por nome, matrícula ou cargo…" value={filtro} onChange={e => setFiltro(e.target.value)} />
        <span className="sutil">{visiveis.length} de {colabs.length}</span>
      </div>
      <div className="tabela-rolavel">
        <table>
          <thead><tr><th>Matrícula</th><th>Nome</th><th>Função</th><th>CC</th><th className="num">Salário</th><th>Situação</th></tr></thead>
          <tbody>
            {visiveis.map(c => (
              <tr key={c.id} className={c.ativo ? '' : 'inativa'}>
                <td>{c.matricula}</td>
                <td>{c.nome}</td>
                <td>
                  <select value={c.funcao_id ?? ''} onChange={e => mudar(c, { funcao_id: e.target.value ? +e.target.value : null })}>
                    <option value="">—</option>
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
    </>
  )
}

// --------------------------------------------------------------------------------------------
// Funções: criar, editar (com confirmação se já usada), substituir por outra e excluir (só sem uso)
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
      <h3>Funções</h3>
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
            Trocar <b>{funcoes.find(f => f.id === substituindo.de)?.nome}</b> por outra função em todos os colaboradores e
            valores por obra. Depois a função antiga é apagada.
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

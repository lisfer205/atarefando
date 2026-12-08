import { useEffect, useMemo, useState } from 'react'
import { NavLink, Route, Routes, useParams } from 'react-router-dom'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { brl, lerCSV, paraNumero, NIVEIS } from '../lib/util'
import { todas } from '../lib/lancamento'
import { Pencil } from 'lucide-react'
import { BotaoIcone, EnviarArquivo } from '../components/ui'

export default function Obra() {
  const { id } = useParams()
  const [obra, setObra] = useState(null)
  useEffect(() => {
    supabase.from('obras').select('*').eq('id', id).maybeSingle().then(({ data }) => setObra(data ?? false))
  }, [id])

  if (obra === null) return <p>Carregando…</p>
  if (obra === false) return <p>Obra não encontrada ou sem acesso.</p>
  return (
    <>
      <h2>{obra.nome} <span className="sutil">{obra.sigla}</span></h2>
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

// ---------------------------------------------------------------------------
// Locais: torres → pavimentos → aptos, e áreas comuns
// ---------------------------------------------------------------------------
function Locais({ obra }) {
  const { gestor } = useAuth()
  const [locais, setLocais] = useState(null)
  const [erro, setErro] = useState('')
  const [torre, setTorre] = useState({ nome: 'Torre A', ini: 1, fim: 20, aptos: 4, sufixo: '', pesos: '' })
  const [area, setArea] = useState('')

  const carregar = () =>
    todas(() => supabase.from('locais').select('*').eq('obra_id', obra.id).order('ordem').order('nome').order('id'))
      .then(setLocais).catch(e => setErro(msgErro(e)))
  useEffect(() => { carregar() }, [obra.id])

  const arvore = useMemo(() => {
    if (!locais) return []
    const filhos = pai => locais.filter(l => l.pai_id === pai)
    return filhos(null).map(t => ({
      ...t,
      pavimentos: filhos(t.id).sort((a, b) => b.ordem - a.ordem).map(p => ({ ...p, aptos: filhos(p.id) })),
    }))
  }, [locais])

  async function gerarTorre(e) {
    e.preventDefault()
    setErro('')
    // "3=0,5; 4=1" → {"3": 0.5}
    const pesos = {}
    for (const par of torre.pesos.split(/[;\s]+/).filter(Boolean)) {
      const [pav, peso] = par.split('=')
      pesos[pav.trim()] = paraNumero(peso)
    }
    const { error } = await supabase.rpc('gerar_torre', {
      p_obra: obra.id, p_torre: torre.nome.trim(), p_pav_inicial: +torre.ini, p_pav_final: +torre.fim,
      p_aptos_por_pav: +torre.aptos, p_sufixo: torre.sufixo.trim(), p_pesos: pesos,
    })
    if (error) return setErro(msgErro(error))
    carregar()
  }

  async function criarArea(e) {
    e.preventDefault()
    setErro('')
    const { error } = await supabase.from('locais').insert({ obra_id: obra.id, tipo: 'area_comum', nome: area.trim() })
    if (error) return setErro(msgErro(error))
    setArea('')
    carregar()
  }

  async function mudarPeso(p) {
    const v = prompt(`Peso do ${p.nome} (1 = pavimento tipo inteiro; 0,5 = meio pavimento tipo):`, String(p.peso).replace('.', ','))
    if (v == null) return
    const { error } = await supabase.from('locais').update({ peso: paraNumero(v) }).eq('id', p.id)
    if (error) return setErro(msgErro(error))
    carregar()
  }

  if (!locais) return <p>Carregando…</p>
  const areas = locais.filter(l => l.tipo === 'area_comum')

  return (
    <>
      {erro && <p className="erro">{erro}</p>}
      {arvore.filter(t => t.tipo === 'torre').map(t => {
        const somaPesos = t.pavimentos.reduce((s, p) => s + Number(p.peso), 0)
        const nAptos = t.pavimentos.reduce((s, p) => s + p.aptos.length, 0)
        return (
          <section key={t.id} className="cartao">
            <h3>{t.nome} <span className="sutil">· {t.pavimentos.length} pavimentos · {nAptos} aptos · {somaPesos.toLocaleString('pt-BR')} pavimentos tipo</span></h3>
            <div className="torre">
              {t.pavimentos.map(p => (
                <div key={p.id} className="pavimento">
                  <button className="rotulo-pav" onClick={() => gestor && mudarPeso(p)} title={gestor ? 'Mudar peso' : ''}>
                    {p.nome.replace(' Pavimento', '')}{Number(p.peso) !== 1 && <small> ×{String(p.peso).replace('.', ',')}</small>}
                  </button>
                  <div className="aptos">
                    {p.aptos.map(a => <span key={a.id} className="apto">{a.nome}</span>)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )
      })}

      {areas.length > 0 && (
        <section className="cartao">
          <h3>Áreas comuns</h3>
          <div className="aptos">{areas.map(a => <span key={a.id} className="apto area">{a.nome}</span>)}</div>
        </section>
      )}

      {gestor && (
        <div className="duas-colunas">
          <form className="cartao" onSubmit={gerarTorre}>
            <h3>Gerar torre</h3>
            <label>Nome<input value={torre.nome} onChange={e => setTorre({ ...torre, nome: e.target.value })} required /></label>
            <div className="linha">
              <label>1º pavimento com aptos<input type="number" value={torre.ini} onChange={e => setTorre({ ...torre, ini: e.target.value })} required /></label>
              <label>Último<input type="number" value={torre.fim} onChange={e => setTorre({ ...torre, fim: e.target.value })} required /></label>
              <label>Aptos por pavimento<input type="number" min="1" value={torre.aptos} onChange={e => setTorre({ ...torre, aptos: e.target.value })} required /></label>
            </div>
            <label>Sufixo do apto (ex.: A → 1503A)<input value={torre.sufixo} onChange={e => setTorre({ ...torre, sufixo: e.target.value })} /></label>
            <label>Pesos diferentes de 1 (ex.: 3=0,5)<input value={torre.pesos} onChange={e => setTorre({ ...torre, pesos: e.target.value })} placeholder="Ex.: 3=0,5 (3º pavimento vale meio)" /></label>
            <p className="sutil pequeno">Aptos numerados como pavimento × 100 + número (301, 302…). Pavimento meio apto, meio lazer: peso 0,5.</p>
            <button>Gerar</button>
          </form>
          <form className="cartao" onSubmit={criarArea}>
            <h3>Nova área comum</h3>
            <label>Nome<input value={area} onChange={e => setArea(e.target.value)} placeholder="Ex.: Subsolo 1" required /></label>
            <button>Adicionar</button>
          </form>
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Tarefas e preços (importados do CSV gerado por scripts/importar_tabela_servicos.py)
// ---------------------------------------------------------------------------
function Tarefas({ obra }) {
  const { gestor } = useAuth()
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
  const { gestor } = useAuth()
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

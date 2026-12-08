import { useMemo, useState } from 'react'
import { Minus, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { agruparPorAla, lerAlas } from '../lib/alas'
import { BotaoIcone, Janela } from './ui'

// Como os aptos são numerados (pav = 15, apto = 1)
export const FORMATOS = {
  cem: { nome: '1501', gerar: (p, i) => `${p * 100 + i}` },
  cem_letra: { nome: '1501A', gerar: (p, i, s) => `${p * 100 + i}${s}`, semAlas: true },
  dez: { nome: '151', gerar: (p, i) => `${p * 10 + i}`, max: 9 },
  traco: { nome: '15-01', gerar: (p, i) => `${p}-${String(i).padStart(2, '0')}` },
}
const rotuloPav = p => p.nome || `${p.numero}º`
const pesoTexto = p => String(p).replace('.', ',')

// Nome do apto n do pavimento; com ala, a letra da ala vai no fim (1501A)
const nomeApto = (cfg, numero, n, ala) =>
  FORMATOS[cfg.formato].gerar(numero, n, ala ? '' : cfg.sufixo.trim()) + (ala ?? '')

// Aptos de um pavimento: [{ nome, ala }]
function gerarPavimento(cfg, alas, numero) {
  const qtd = +cfg.aptos
  if (!alas.length) return Array.from({ length: qtd }, (_, k) => ({ nome: nomeApto(cfg, numero, k + 1), ala: '' }))
  return alas.flatMap((ala, j) => Array.from({ length: qtd }, (_, k) => ({
    nome: nomeApto(cfg, numero, (cfg.continua ? j * qtd : 0) + k + 1, ala), ala,
  })))
}

// Assistente em 3 passos: 1) nome (ou copiar) · 2) andares, alas e numeração · 3) ajustar andar a andar
export default function AssistenteTorre({ obraId, torres, aoFechar, aoCriar }) {
  const [passo, setPasso] = useState(1)
  const [nome, setNome] = useState(`Torre ${String.fromCharCode(65 + torres.length)}`)
  const [copiar, setCopiar] = useState('')
  const [troca, setTroca] = useState({ de: '', para: '' })
  const [cfg, setCfg] = useState({ ini: 1, fim: 15, aptos: 4, formato: 'cem', sufixo: 'A', comAlas: false, alas: 'A, B', continua: false })
  const [pavs, setPavs] = useState(null)       // [{ numero, nome, peso, aptos: [{ nome, ala }] }], do alto para baixo
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const alas = cfg.comAlas ? lerAlas(cfg.alas) : []
  const formato = FORMATOS[cfg.formato]
  const max = formato.max
  const geradas = useMemo(() => {
    const ini = +cfg.ini, fim = +cfg.fim
    if (!(fim >= ini) || fim - ini > 80 || !(+cfg.aptos >= 1) || (max && +cfg.aptos > max) || (cfg.comAlas && !alas.length)) return []
    return Array.from({ length: fim - ini + 1 }, (_, k) => fim - k)
      .map(n => ({ numero: n, nome: '', peso: 1, aptos: gerarPavimento(cfg, alas, n) }))
  }, [cfg, max, alas.join()])   // eslint-disable-line react-hooks/exhaustive-deps

  function avancar1(e) {
    e.preventDefault()
    setErro('')
    if (!nome.trim()) return setErro('Dê um nome para a torre.')
    if (torres.some(t => t.nome.toLowerCase() === nome.trim().toLowerCase())) return setErro('Já existe uma torre com esse nome nesta obra.')
    if (copiar) {
      const base = torres.find(t => t.id === +copiar)
      const trocar = a => troca.de ? a.split(troca.de).join(troca.para) : a
      setPavs(base.pavimentos.map(p => ({
        numero: p.ordem, nome: /^\d+º Pavimento$/.test(p.nome) ? '' : p.nome, peso: Number(p.peso),
        aptos: p.aptos.filter(a => a.ativo).map(a => ({ nome: trocar(a.nome), ala: a.ala ? trocar(a.ala) : '' })),
      })))
      setPasso(3)
    } else setPasso(2)
  }

  function mudarFormato(k) {
    // com alas, a letra no fim é a da ala: o formato 1501A vira 1501 + ala
    setCfg({ ...cfg, formato: k, comAlas: FORMATOS[k].semAlas ? false : cfg.comAlas })
  }

  // ajustes do passo 3
  const mudarPav = (i, campos) => setPavs(pavs.map((p, k) => k === i ? { ...p, ...campos } : p))
  function qtdAptos(i, ala, delta) {
    const p = pavs[i]
    const daAla = p.aptos.filter(a => a.ala === ala)
    if (delta < 0) {
      if (!daAla.length) return
      const ultimo = daAla.at(-1)
      return mudarPav(i, { aptos: p.aptos.filter(a => a !== ultimo) })
    }
    // próximo número depois do último apto desta ala (ou o primeiro livre)
    const usados = new Set(p.aptos.map(a => a.nome))
    const ultimo = daAla.at(-1)?.nome
    let n = 1
    for (let k = 1; k <= 300 && ultimo; k++) if (nomeApto(cfg, p.numero, k, ala) === ultimo) { n = k + 1; break }
    while (usados.has(nomeApto(cfg, p.numero, n, ala)) && n < 300) n++
    const novo = { nome: nomeApto(cfg, p.numero, n, ala), ala }
    const pos = ultimo ? p.aptos.indexOf(daAla.at(-1)) + 1 : p.aptos.length
    mudarPav(i, { aptos: [...p.aptos.slice(0, pos), novo, ...p.aptos.slice(pos)] })
  }
  function editarApto(i, apto) {
    const v = prompt('Nome do apto (deixe vazio para remover):', apto.nome)
    if (v == null) return
    const aptos = v.trim()
      ? pavs[i].aptos.map(a => a === apto ? { ...a, nome: v.trim() } : a)
      : pavs[i].aptos.filter(a => a !== apto)
    mudarPav(i, { aptos })
  }
  function renomearPav(i) {
    const v = prompt('Nome do pavimento (ex.: Cobertura, Lazer). Vazio = só o número:', pavs[i].nome)
    if (v != null) mudarPav(i, { nome: v.trim() })
  }
  function adicionarAndar() {
    const topo = pavs.length ? Math.max(...pavs.map(p => p.numero)) + 1 : 1
    const modelo = pavs[0]
    const aptos = modelo
      ? agruparPorAla(modelo.aptos).flatMap(g => g.aptos.map((_, k) => ({ nome: nomeApto(cfg, topo, k + 1, g.ala), ala: g.ala })))
      : gerarPavimento(cfg, alas, topo)
    setPavs([{ numero: topo, nome: '', peso: 1, aptos }, ...pavs])
  }

  async function criar() {
    setErro('')
    const lista = pavs.filter(p => p.aptos.length || p.nome)
    if (!lista.length) return setErro('A torre precisa de pelo menos um pavimento.')
    const repetidos = lista.flatMap(p => p.aptos.map(a => a.nome).filter((a, i, t) => t.indexOf(a) !== i))
    if (repetidos.length) return setErro(`Apto repetido no mesmo pavimento: ${[...new Set(repetidos)].join(', ')}`)
    setSalvando(true)
    const { error } = await supabase.rpc('criar_torre', {
      p: {
        obra_id: obraId, nome: nome.trim(),
        pavimentos: [...lista].reverse().map(p => ({
          numero: p.numero, nome: p.nome || null, peso: p.peso,
          aptos: p.aptos.map(a => a.ala ? { nome: a.nome, ala: a.ala } : a.nome),
        })),
      },
    })
    setSalvando(false)
    if (error) return setErro(msgErro(error))
    aoCriar()
  }

  const total = lista => lista.reduce((s, p) => s + p.aptos.length, 0)
  const temAlas = pavs?.some(p => p.aptos.some(a => a.ala))
  return (
    <Janela titulo="Nova torre" aoFechar={aoFechar} largura={680}>
      <ol className="passos">
        {['Nome', 'Andares, alas e numeração', 'Conferir e ajustar'].map((t, k) => (
          <li key={t} className={passo === k + 1 ? 'atual' : passo > k + 1 ? 'feito' : ''}>{t}</li>
        ))}
      </ol>

      {passo === 1 && (
        <form onSubmit={avancar1}>
          <label>Nome da torre<input value={nome} onChange={e => setNome(e.target.value)} placeholder="Ex.: Torre AB" autoFocus required /></label>
          {torres.length > 0 && (
            <label>Começar de
              <select value={copiar} onChange={e => setCopiar(e.target.value)}>
                <option value="">Do zero</option>
                {torres.map(t => <option key={t.id} value={t.id}>Cópia da {t.nome} ({t.pavimentos.length} pav., {total(t.pavimentos)} aptos)</option>)}
              </select>
            </label>
          )}
          {copiar && (
            <div className="linha">
              <label>Trocar no nome dos aptos<input value={troca.de} onChange={e => setTroca({ ...troca, de: e.target.value })} placeholder="Ex.: A" /></label>
              <label>por<input value={troca.para} onChange={e => setTroca({ ...troca, para: e.target.value })} placeholder="Ex.: C" /></label>
            </div>
          )}
          {erro && <p className="erro">{erro}</p>}
          <div className="acoes"><button>Continuar</button></div>
        </form>
      )}

      {passo === 2 && (
        <>
          <div className="linha">
            <label>Do pavimento<input type="number" inputMode="numeric" value={cfg.ini} onChange={e => setCfg({ ...cfg, ini: e.target.value })} /></label>
            <label>até o<input type="number" inputMode="numeric" value={cfg.fim} onChange={e => setCfg({ ...cfg, fim: e.target.value })} /></label>
          </div>

          <p className="pequeno">O pavimento é dividido em alas?</p>
          <div className="segmentos">
            <button type="button" className={!cfg.comAlas ? 'ligado' : ''} onClick={() => setCfg({ ...cfg, comAlas: false })}>Não</button>
            <button type="button" className={cfg.comAlas ? 'ligado' : ''}
              onClick={() => setCfg({ ...cfg, comAlas: true, formato: formato.semAlas ? 'cem' : cfg.formato })}>Sim, tem alas</button>
          </div>
          <div className="linha">
            {cfg.comAlas && (
              <label>Alas<input value={cfg.alas} onChange={e => setCfg({ ...cfg, alas: e.target.value })} placeholder="Ex.: A, B" /></label>
            )}
            <label>{cfg.comAlas ? 'Aptos por ala, em cada andar' : 'Aptos por andar'}
              <input type="number" min="1" inputMode="numeric" value={cfg.aptos} onChange={e => setCfg({ ...cfg, aptos: e.target.value })} />
            </label>
          </div>
          {cfg.comAlas && (
            <>
              <p className="pequeno sutil">Cada apto termina com a letra da sua ala: {alas.map(a => nomeApto(cfg, +cfg.fim || 15, 1, a)).join(', ')}…</p>
              {alas.length > 1 && (
                <label className="check pequeno">
                  <input type="checkbox" checked={cfg.continua} onChange={e => setCfg({ ...cfg, continua: e.target.checked })} />
                  A numeração continua de uma ala para a outra ({nomeApto(cfg, 15, 1, alas[0])}–{nomeApto(cfg, 15, +cfg.aptos || 1, alas[0])}, {nomeApto(cfg, 15, (+cfg.aptos || 1) + 1, alas[1])}…)
                </label>
              )}
            </>
          )}

          <p className="pequeno">Numeração dos aptos</p>
          <div className="segmentos">
            {Object.entries(FORMATOS).filter(([, f]) => !(cfg.comAlas && f.semAlas)).map(([k, f]) => (
              <button type="button" key={k} className={cfg.formato === k ? 'ligado' : ''} onClick={() => mudarFormato(k)}>
                {k === 'cem_letra' ? `1501${cfg.sufixo || 'A'}` : f.nome + (cfg.comAlas ? (alas[0] ?? '') : '')}
              </button>
            ))}
          </div>
          {cfg.formato === 'cem_letra' && (
            <label>Letra no fim<input value={cfg.sufixo} onChange={e => setCfg({ ...cfg, sufixo: e.target.value })} maxLength={3} style={{ maxWidth: 100 }} /></label>
          )}
          {max && +cfg.aptos > max && <p className="aviso pequeno">Nesse formato cabem até {max} aptos {cfg.comAlas ? 'por ala' : 'por andar'}.</p>}
          {cfg.comAlas && !alas.length && <p className="aviso pequeno">Informe as alas, por exemplo: A, B.</p>}
          <p className="pequeno sutil">Pavimento meio apto, meio lazer, cobertura com menos aptos, nomes diferentes: tudo isso se ajusta no próximo passo.</p>
          <PreviaTorre pavs={geradas} />
          <div className="acoes">
            <button className="secundario" onClick={() => setPasso(1)}>Voltar</button>
            <button disabled={!geradas.length} onClick={() => { setPavs(geradas); setPasso(3) }}>Continuar</button>
          </div>
        </>
      )}

      {passo === 3 && pavs && (
        <>
          <p className="pequeno sutil">
            <b>{nome}</b>: {pavs.length} pavimentos, {total(pavs)} aptos. Toque no andar para alternar peso 1 / 0,5 (meio pavimento tipo).
            Toque num apto para renomear ou remover.{temAlas && ' Os botões − e + ficam em cada ala.'}
          </p>
          <div className="assistente-torre">
            <button type="button" className="mini secundario" onClick={adicionarAndar}><Plus size={14} /> Andar acima</button>
            {pavs.map((p, i) => (
              <div key={`${p.numero}-${i}`} className="pavimento">
                <button type="button" className={`rotulo-pav ${p.peso !== 1 ? 'meio' : ''}`} title="Alternar peso 1 / 0,5"
                  onClick={() => mudarPav(i, { peso: p.peso === 1 ? 0.5 : 1 })}>
                  {rotuloPav(p)}{p.peso !== 1 && <small> ×{pesoTexto(p.peso)}</small>}
                </button>
                <div className="aptos">
                  {(p.aptos.length ? agruparPorAla(p.aptos) : [{ ala: '', aptos: [] }]).map(g => (
                    <div key={g.ala} className={`ala-grupo ${g.ala ? 'com-ala' : ''}`}>
                      {g.ala && <span className="ala-rotulo">Ala {g.ala}</span>}
                      {g.aptos.map((a, k) => <button type="button" key={k} className="apto" onClick={() => editarApto(i, a)}>{a.nome}</button>)}
                      {!g.aptos.length && <span className="sutil pequeno">sem aptos</span>}
                      <BotaoIcone icone={Minus} titulo={`Um apto a menos${g.ala ? ` na ala ${g.ala}` : ''}`} tamanho={15} aoClicar={() => qtdAptos(i, g.ala, -1)} />
                      <BotaoIcone icone={Plus} titulo={`Um apto a mais${g.ala ? ` na ala ${g.ala}` : ''}`} tamanho={15} aoClicar={() => qtdAptos(i, g.ala, 1)} />
                    </div>
                  ))}
                </div>
                <div className="ajustes-pav">
                  <BotaoIcone icone={Pencil} titulo="Dar nome ao andar" tamanho={15} aoClicar={() => renomearPav(i)} />
                  <BotaoIcone icone={Trash2} titulo="Tirar este andar" perigo tamanho={15} aoClicar={() => setPavs(pavs.filter((_, k) => k !== i))} />
                </div>
              </div>
            ))}
          </div>
          {erro && <p className="erro">{erro}</p>}
          <div className="acoes">
            <button className="secundario" onClick={() => setPasso(copiar ? 1 : 2)}>Voltar</button>
            <button disabled={salvando} onClick={criar}>{salvando ? 'Criando…' : `Criar ${nome.trim()}`}</button>
          </div>
        </>
      )}
    </Janela>
  )
}

// Desenho da torre (só leitura), do último andar para o primeiro
function PreviaTorre({ pavs }) {
  if (!pavs.length) return <p className="aviso pequeno">Confira os números acima: o último pavimento precisa ser maior ou igual ao primeiro.</p>
  const mostrar = pavs.length > 8 ? [...pavs.slice(0, 3), null, ...pavs.slice(-3)] : pavs
  return (
    <div className="torre previa-torre">
      {mostrar.map((p, k) => p ? (
        <div key={k} className="pavimento">
          <span className="rotulo-pav">{rotuloPav(p)}</span>
          <AptosPorAla aptos={p.aptos} />
        </div>
      ) : <div key={k} className="sutil pequeno reticencias">⋮ mais {pavs.length - 6} andares</div>)}
      <p className="pequeno sutil">{pavs.length} pavimentos · {pavs.reduce((s, p) => s + p.aptos.length, 0)} aptos</p>
    </div>
  )
}

// Aptos de um andar, separados por ala (só leitura)
export function AptosPorAla({ aptos, render = a => <span key={a.id ?? a.nome} className={`apto ${a.ativo === false ? 'inativa' : ''}`}>{a.nome}</span>, extra }) {
  return (
    <div className="aptos">
      {agruparPorAla(aptos).map(g => (
        <div key={g.ala} className={`ala-grupo ${g.ala ? 'com-ala' : ''}`}>
          {g.ala && <span className="ala-rotulo">Ala {g.ala}</span>}
          {g.aptos.map(render)}
        </div>
      ))}
      {extra}
    </div>
  )
}

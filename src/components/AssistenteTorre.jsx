import { useMemo, useState } from 'react'
import { Minus, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase, msgErro } from '../lib/supabase'
import { BotaoIcone, Janela } from './ui'

// Como os aptos são numerados (pav = 15, apto = 1)
export const FORMATOS = {
  cem: { nome: '1501', gerar: (p, i) => `${p * 100 + i}` },
  cem_letra: { nome: '1501A', gerar: (p, i, s) => `${p * 100 + i}${s}` },
  dez: { nome: '151', gerar: (p, i) => `${p * 10 + i}`, max: 9 },
  traco: { nome: '15-01', gerar: (p, i) => `${p}-${String(i).padStart(2, '0')}` },
}
const gerarAptos = (numero, qtd, formato, sufixo) =>
  Array.from({ length: qtd }, (_, k) => FORMATOS[formato].gerar(numero, k + 1, sufixo))
const rotuloPav = p => p.nome || `${p.numero}º`
const pesoTexto = p => String(p).replace('.', ',')

// Assistente em 3 passos: 1) nome (ou copiar) · 2) andares e numeração · 3) ajustar andar a andar
export default function AssistenteTorre({ obraId, torres, aoFechar, aoCriar }) {
  const [passo, setPasso] = useState(1)
  const [nome, setNome] = useState(`Torre ${String.fromCharCode(65 + torres.length)}`)
  const [copiar, setCopiar] = useState('')
  const [troca, setTroca] = useState({ de: '', para: '' })
  const [cfg, setCfg] = useState({ ini: 1, fim: 15, aptos: 4, formato: 'cem', sufixo: 'A' })
  const [pavs, setPavs] = useState(null)       // [{ numero, nome, peso, aptos: [] }], do alto para baixo
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const max = FORMATOS[cfg.formato].max
  const geradas = useMemo(() => {
    const ini = +cfg.ini, fim = +cfg.fim, qtd = Math.min(+cfg.aptos, max ?? 99)
    if (!(fim >= ini) || fim - ini > 80 || !(qtd >= 1)) return []
    return Array.from({ length: fim - ini + 1 }, (_, k) => fim - k)
      .map(n => ({ numero: n, nome: '', peso: 1, aptos: gerarAptos(n, qtd, cfg.formato, cfg.sufixo.trim()) }))
  }, [cfg, max])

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
        aptos: p.aptos.filter(a => a.ativo).map(a => trocar(a.nome)),
      })))
      setPasso(3)
    } else setPasso(2)
  }

  // ajustes do passo 3
  const mudarPav = (i, campos) => setPavs(pavs.map((p, k) => k === i ? { ...p, ...campos } : p))
  function qtdAptos(i, delta) {
    const p = pavs[i], qtd = Math.max(0, p.aptos.length + delta)
    if (delta > 0) {
      const novos = gerarAptos(p.numero, qtd, cfg.formato, cfg.sufixo.trim())
      const usados = new Set(p.aptos)
      mudarPav(i, { aptos: [...p.aptos, ...novos.filter(a => !usados.has(a)).slice(0, delta)] })
    } else mudarPav(i, { aptos: p.aptos.slice(0, qtd) })
  }
  function editarApto(i, k) {
    const v = prompt('Nome do apto (deixe vazio para remover):', pavs[i].aptos[k])
    if (v == null) return
    const aptos = [...pavs[i].aptos]
    if (v.trim()) aptos[k] = v.trim(); else aptos.splice(k, 1)
    mudarPav(i, { aptos })
  }
  function renomearPav(i) {
    const v = prompt('Nome do pavimento (ex.: Cobertura, Lazer). Vazio = só o número:', pavs[i].nome)
    if (v != null) mudarPav(i, { nome: v.trim() })
  }
  function adicionarAndar() {
    const topo = pavs.length ? Math.max(...pavs.map(p => p.numero)) + 1 : 1
    const qtd = pavs[0]?.aptos.length || +cfg.aptos
    setPavs([{ numero: topo, nome: '', peso: 1, aptos: gerarAptos(topo, qtd, cfg.formato, cfg.sufixo.trim()) }, ...pavs])
  }

  async function criar() {
    setErro('')
    const lista = pavs.filter(p => p.aptos.length || p.nome)
    if (!lista.length) return setErro('A torre precisa de pelo menos um pavimento.')
    const repetidos = lista.flatMap(p => p.aptos.filter((a, i, t) => t.indexOf(a) !== i))
    if (repetidos.length) return setErro(`Apto repetido no mesmo pavimento: ${[...new Set(repetidos)].join(', ')}`)
    setSalvando(true)
    const { error } = await supabase.rpc('criar_torre', {
      p: { obra_id: obraId, nome: nome.trim(), pavimentos: [...lista].reverse().map(p => ({ numero: p.numero, nome: p.nome || null, peso: p.peso, aptos: p.aptos })) },
    })
    setSalvando(false)
    if (error) return setErro(msgErro(error))
    aoCriar()
  }

  const total = lista => lista.reduce((s, p) => s + p.aptos.length, 0)
  return (
    <Janela titulo="Nova torre" aoFechar={aoFechar} largura={640}>
      <ol className="passos">
        {['Nome', 'Andares e numeração', 'Conferir e ajustar'].map((t, k) => (
          <li key={t} className={passo === k + 1 ? 'atual' : passo > k + 1 ? 'feito' : ''}>{t}</li>
        ))}
      </ol>

      {passo === 1 && (
        <form onSubmit={avancar1}>
          <label>Nome da torre<input value={nome} onChange={e => setNome(e.target.value)} placeholder="Ex.: Torre B" autoFocus required /></label>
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
              <label>por<input value={troca.para} onChange={e => setTroca({ ...troca, para: e.target.value })} placeholder="Ex.: B" /></label>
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
            <label>Aptos por andar<input type="number" min="1" inputMode="numeric" value={cfg.aptos} onChange={e => setCfg({ ...cfg, aptos: e.target.value })} /></label>
          </div>
          <p className="pequeno">Numeração dos aptos</p>
          <div className="segmentos">
            {Object.entries(FORMATOS).map(([k, f]) => (
              <button type="button" key={k} className={cfg.formato === k ? 'ligado' : ''} onClick={() => setCfg({ ...cfg, formato: k })}>
                {k === 'cem_letra' ? `1501${cfg.sufixo || 'A'}` : f.nome}
              </button>
            ))}
          </div>
          {cfg.formato === 'cem_letra' && (
            <label>Letra no fim<input value={cfg.sufixo} onChange={e => setCfg({ ...cfg, sufixo: e.target.value })} maxLength={3} style={{ maxWidth: 100 }} /></label>
          )}
          {max && +cfg.aptos > max && <p className="aviso pequeno">Nesse formato cabem até {max} aptos por andar.</p>}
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
            Toque num apto para renomear ou remover.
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
                  {p.aptos.map((a, k) => <button type="button" key={k} className="apto" onClick={() => editarApto(i, k)}>{a}</button>)}
                  {!p.aptos.length && <span className="sutil pequeno">sem aptos</span>}
                </div>
                <div className="ajustes-pav">
                  <BotaoIcone icone={Minus} titulo="Um apto a menos" tamanho={15} aoClicar={() => qtdAptos(i, -1)} />
                  <BotaoIcone icone={Plus} titulo="Um apto a mais" tamanho={15} aoClicar={() => qtdAptos(i, 1)} />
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
  if (!pavs.length) return <p className="aviso pequeno">Confira os pavimentos: o último precisa ser maior ou igual ao primeiro.</p>
  const mostrar = pavs.length > 8 ? [...pavs.slice(0, 3), null, ...pavs.slice(-3)] : pavs
  return (
    <div className="torre previa-torre">
      {mostrar.map((p, k) => p ? (
        <div key={k} className="pavimento">
          <span className="rotulo-pav">{rotuloPav(p)}</span>
          <div className="aptos">{p.aptos.map(a => <span key={a} className="apto">{a}</span>)}</div>
        </div>
      ) : <div key={k} className="sutil pequeno reticencias">⋮ mais {pavs.length - 6} andares</div>)}
      <p className="pequeno sutil">{pavs.length} pavimentos · {pavs.reduce((s, p) => s + p.aptos.length, 0)} aptos</p>
    </div>
  )
}

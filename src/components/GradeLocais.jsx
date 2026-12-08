import { useMemo, useState } from 'react'
import { agruparPorAla } from '../lib/alas'

// Grade para escolher os locais de uma tarefa, colorida pelo que já foi executado.
//   nivel: apto | pavimento | torre | verba
//   execucao: Map(local_id → { percentual, em_execucao })
//   travar: true para tarefa (item 100% não pode ser escolhido); false para retrabalho
export default function GradeLocais({ locais, nivel, torreId, execucao, selecionados, alternar, travar }) {
  const arvore = useMemo(() => {
    const filhos = new Map()
    for (const l of locais) {
      const k = l.pai_id ?? 0
      if (!filhos.has(k)) filhos.set(k, [])
      filhos.get(k).push(l)
    }
    const de = id => (filhos.get(id) ?? []).slice()
    const torres = de(0).filter(l => l.tipo === 'torre').sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))
      .filter(t => !torreId || t.id === torreId)
      .map(t => ({
        ...t,
        pavimentos: de(t.id).filter(p => p.tipo === 'pavimento').sort((a, b) => b.ordem - a.ordem)
          .map(p => ({ ...p, aptos: de(p.id).filter(a => a.tipo === 'apto').sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome)) })),
      }))
    const areas = locais.filter(l => l.tipo === 'area_comum').sort((a, b) => a.nome.localeCompare(b.nome))
    return { torres, areas }
  }, [locais, torreId])

  const [torreAberta, setTorreAberta] = useState(null)
  const torre = arvore.torres.find(t => t.id === torreAberta) ?? arvore.torres[0]

  const info = id => execucao.get(id) ?? { percentual: 0, em_execucao: false }
  const livre = id => !travar || info(id).percentual < 100

  const celula = (l, rotulo) => {
    const e = info(l.id)
    const cls = ['cel']
    if (e.percentual >= 100) cls.push('feito')
    else if (e.percentual > 0) cls.push('parcial')
    if (e.em_execucao) cls.push('andamento')
    if (selecionados.has(l.id)) cls.push('sel')
    return (
      <button type="button" key={l.id} className={cls.join(' ')} disabled={!livre(l.id)} onClick={() => alternar([l.id])}
        title={e.percentual ? `${e.percentual}% lançado${e.em_execucao ? ' (em execução)' : ''}` : 'Livre'}>
        {rotulo ?? l.nome}
        {e.percentual > 0 && e.percentual < 100 && <small>{e.percentual}%</small>}
      </button>
    )
  }

  const escolhaTorre = arvore.torres.length > 1 && (
    <div className="chips" style={{ marginBottom: '.5rem' }}>
      {arvore.torres.map(t => (
        <button type="button" key={t.id} className={`chip ${t.id === torre?.id ? 'ligado' : ''}`} onClick={() => setTorreAberta(t.id)}>{t.nome}</button>
      ))}
    </div>
  )

  if (nivel === 'apto') {
    if (!torre) return <p className="sutil">Esta obra ainda não tem torres cadastradas.</p>
    return (
      <>
        {escolhaTorre}
        <div className="torre">
          {torre.pavimentos.map(p => {
            const disp = p.aptos.filter(a => livre(a.id)).map(a => a.id)
            const todos = disp.length > 0 && disp.every(id => selecionados.has(id))
            return (
              <div key={p.id} className="pavimento">
                <button type="button" className="rotulo-pav" disabled={!disp.length}
                  onClick={() => alternar(disp, !todos)} title="Escolher o pavimento inteiro">
                  {p.nome.replace(' Pavimento', '')}
                </button>
                <div className="aptos">
                  {agruparPorAla(p.aptos).map(g => {
                    if (!g.ala) return g.aptos.map(a => celula(a))
                    const dispAla = g.aptos.filter(a => livre(a.id)).map(a => a.id)
                    const todaAla = dispAla.length > 0 && dispAla.every(id => selecionados.has(id))
                    return (
                      <div key={g.ala} className="ala-grupo com-ala">
                        <button type="button" className="ala-rotulo" disabled={!dispAla.length}
                          onClick={() => alternar(dispAla, !todaAla)} title={`Escolher a ala ${g.ala} inteira deste andar`}>Ala {g.ala}</button>
                        {g.aptos.map(a => celula(a))}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
        <Legenda />
      </>
    )
  }

  if (nivel === 'pavimento') {
    if (!torre) return <p className="sutil">Esta obra ainda não tem torres cadastradas.</p>
    return (
      <>
        {escolhaTorre}
        <div className="aptos">
          {torre.pavimentos.map(p => (
            celula(p, p.nome.replace(' Pavimento', ' pav') + (Number(p.peso) !== 1 ? ` ×${String(p.peso).replace('.', ',')}` : ''))
          ))}
        </div>
        <Legenda />
      </>
    )
  }

  // torre, ou verba (torre inteira ou área comum)
  return (
    <>
      <div className="aptos">
        {arvore.torres.map(t => celula(t))}
        {nivel === 'verba' && arvore.areas.map(a => celula(a))}
      </div>
      <Legenda />
    </>
  )
}

function Legenda() {
  return (
    <p className="legenda">
      <span className="cel">livre</span>
      <span className="cel parcial">parcial</span>
      <span className="cel andamento">em execução</span>
      <span className="cel feito">100%</span>
      <span className="cel sel">escolhido</span>
    </p>
  )
}

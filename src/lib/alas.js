// Agrupa os aptos de um pavimento por ala, na ordem em que aparecem.
// Sem ala nenhuma → um grupo só, com ala ''.
export function agruparPorAla(aptos) {
  const grupos = new Map()
  for (const a of aptos) {
    const k = a.ala ?? ''
    if (!grupos.has(k)) grupos.set(k, [])
    grupos.get(k).push(a)
  }
  return [...grupos].map(([ala, lista]) => ({ ala, aptos: lista }))
}

// "A, B" / "A B" / "A;B" → ['A', 'B']
export const lerAlas = texto => [...new Set(texto.split(/[\s,;/]+/).map(s => s.trim().toUpperCase()).filter(Boolean))]

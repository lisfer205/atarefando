// Locais digitados (lançamento em lote) ⇄ ids de locais.
//
// Exemplos (a torre só é preciso dizer quando o serviço vale em mais de uma):
//   por pavimento:  "5 a 8"  "5-8, 10"  "AB 5 a 8; C 3, 4"  "térreo"
//   por apto:       "501-504"  "501, 503"  "5º" (o andar inteiro)  "5º a 8º"  "AB 201A"
//   por torre:      "AB, C"  "todas"
//   verba:          nome da torre ou da área comum ("subsolo", "térreo", "AB")

export const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim()

// "Torre AB" → ['TORRE AB', 'AB', 'TAB']
const apelidos = t => {
  const n = norm(t.nome), curto = n.replace(/^TORRE\s+/, '')
  return [...new Set([n, curto, 'T' + curto, 'T' + curto.replace(/\s+/g, '')])]
}
export const nomeCurtoTorre = t => t.nome.replace(/^torre\s+/i, '')
const numeroDoPav = p => { const m = /^(\d+)/.exec(p.nome.trim()); return m ? Number(m[1]) : null }
// número do apto sem a letra ("501C" → 501)
const numeroDoApto = a => { const m = /^(\d+)/.exec(norm(a.nome)); return m ? Number(m[1]) : null }

// Árvore da obra: torres → pavimentos → aptos, e as áreas comuns
export function montarArvore(locais) {
  const filhos = new Map()
  for (const l of locais) {
    const k = l.pai_id ?? 0
    if (!filhos.has(k)) filhos.set(k, [])
    filhos.get(k).push(l)
  }
  const de = id => filhos.get(id) ?? []
  const torres = de(0).filter(l => l.tipo === 'torre').sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))
    .map(t => ({
      ...t,
      apelidos: apelidos(t),
      pavimentos: de(t.id).filter(p => p.tipo === 'pavimento').sort((a, b) => a.ordem - b.ordem)
        .map(p => ({ ...p, numero: numeroDoPav(p), aptos: de(p.id).filter(a => a.tipo === 'apto') })),
    }))
  const areas = locais.filter(l => l.tipo === 'area_comum')
  return { torres, areas }
}

// texto → { ids, erros }
//   nivel: apto | pavimento | torre | verba;  torresServico: ids das torres em que o serviço vale (null = todas)
export function interpretarLocais(texto, nivel, torresServico, arvore) {
  const erros = []
  const ids = new Set()
  const torres = arvore.torres.filter(t => !torresServico || torresServico.includes(t.id))
  const t0 = norm(texto)
  if (!t0) return { ids: [], erros: [] }
  const acharTorre = tok => torres.find(t => t.apelidos.includes(tok))

  // torre / verba: pedaços separados por vírgula
  if (nivel === 'torre' || nivel === 'verba') {
    for (const pedaco of t0.split(/[,;|\n]+|\s+E\s+/).map(x => x.trim()).filter(Boolean)) {
      if (/^TODAS?( AS TORRES)?$/.test(pedaco)) { torres.forEach(t => ids.add(t.id)); continue }
      const t = acharTorre(pedaco)
      if (t) { ids.add(t.id); continue }
      if (nivel === 'verba') {
        const iguais = arvore.areas.filter(a => norm(a.nome) === pedaco)
        const parecidos = iguais.length ? iguais : arvore.areas.filter(a => norm(a.nome).includes(pedaco))
        if (parecidos.length === 1) { ids.add(parecidos[0].id); continue }
        if (parecidos.length > 1) { erros.push(`"${pedaco}" bate com ${parecidos.map(a => a.nome).join(', ')}: escreva o nome inteiro`); continue }
      }
      erros.push(`não achei "${pedaco}"`)
    }
    return { ids: [...ids], erros }
  }

  // apto / pavimento: fichas com números, intervalos e o nome da torre na frente
  const fichas = t0
    .replace(/\bTORRE\s+/g, '')
    .replace(/\b(PAVIMENTOS?|PAVS?|ANDAR(ES)?)\b\.?/g, '')
    .replace(/(\d+[ºO°]?)\s*(?:-|\bA\b|\bATE\b|\bAO\b|À)\s*(\d+[ºO°]?)/g, '$1~$2')
    .split(/[\s,;|+\n]+/).filter(Boolean)
  let torre = torres.length === 1 ? torres[0] : null
  for (const f of fichas) {
    const t = acharTorre(f)
    if (t) { torre = t; continue }
    if (!torre) {
      erros.push(torres.length ? `diga a torre antes de "${f}" (${torres.map(nomeCurtoTorre).join(' ou ')})` : 'a obra não tem torre')
      continue
    }
    const pav = n => torre.pavimentos.find(p => p.numero === n)
    const faixa = /^(\d+)([ºO°]?)(?:~(\d+)([ºO°]?))?$/.exec(f)
    if (/^TOD[OA]S?$/.test(f)) {
      torre.pavimentos.forEach(p => nivel === 'pavimento' ? ids.add(p.id) : p.aptos.forEach(a => ids.add(a.id)))
      continue
    }
    if (faixa) {
      const de = Number(faixa[1]), ate = Number(faixa[3] ?? faixa[1])
      const andar = Boolean(faixa[2] || faixa[4])
      if (ate < de || ate - de > 400) { erros.push(`intervalo estranho: "${f.replace('~', ' a ')}"`); continue }
      for (let n = de; n <= ate; n++) {
        if (nivel === 'pavimento' || andar) {
          const p = pav(n)
          if (!p) { if (de === ate || nivel === 'pavimento') erros.push(`${nomeCurtoTorre(torre)} não tem o ${n}º pavimento`); continue }
          if (nivel === 'pavimento') ids.add(p.id); else p.aptos.forEach(a => ids.add(a.id))
        } else {
          // "501" acha o apto 501, ou os aptos 501A/501B/501C da torre
          const aptos = torre.pavimentos.flatMap(p => p.aptos)
          const exatos = aptos.filter(x => norm(x.nome) === String(n))
          const achados = exatos.length ? exatos : aptos.filter(x => numeroDoApto(x) === n)
          achados.forEach(a => ids.add(a.id))
          if (!achados.length && de === ate) erros.push(`${nomeCurtoTorre(torre)} não tem o apto ${n}`)
          if (achados.length) faixa.achou = true
        }
      }
      if (nivel === 'apto' && !(faixa[2] || faixa[4]) && de !== ate && !faixa.achou) erros.push(`${nomeCurtoTorre(torre)} não tem aptos de ${de} a ${ate}`)
      continue
    }
    // nome escrito: "TERREO", "COBERTURA", "201A"…
    if (nivel === 'pavimento') {
      const ps = torre.pavimentos.filter(p => norm(p.nome).startsWith(f))
      if (ps.length === 1) { ids.add(ps[0].id); continue }
    } else {
      const a = torre.pavimentos.flatMap(p => p.aptos).find(x => norm(x.nome) === f)
      if (a) { ids.add(a.id); continue }
    }
    erros.push(`não achei "${f}" na ${torre.nome}`)
  }
  return { ids: [...ids], erros: erros.map(e => e.replace(/~/g, ' a ')) }
}

// ids → texto curto ("AB 5-8, 10; C 3"), para mostrar o que saiu da grade
export function descreverLocais(ids, nivel, torresServico, arvore) {
  const set = new Set(ids)
  if (!set.size) return ''
  const torres = arvore.torres.filter(t => !torresServico || torresServico.includes(t.id))
  if (nivel === 'torre' || nivel === 'verba') {
    return [
      ...arvore.torres.filter(t => set.has(t.id)).map(nomeCurtoTorre),
      ...arvore.areas.filter(a => set.has(a.id)).map(a => a.nome),
    ].join(', ')
  }
  const comprimir = rotulos => {
    const nums = rotulos.filter(r => /^\d+$/.test(r)).map(Number).sort((a, b) => a - b)
    const outros = rotulos.filter(r => !/^\d+$/.test(r))
    const partes = []
    for (let i = 0; i < nums.length; i++) {
      let j = i
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++
      partes.push(j > i ? `${nums[i]}-${nums[j]}` : String(nums[i]))
      i = j
    }
    return [...partes, ...outros].join(', ')
  }
  const blocos = []
  for (const t of torres) {
    let rotulos = []
    if (nivel === 'pavimento') {
      rotulos = t.pavimentos.filter(p => set.has(p.id)).map(p => p.numero != null ? String(p.numero) : p.nome)
    } else {
      // o número basta quando só um apto da torre tem aquele número ("501C" → "501")
      const porNumero = new Map()
      for (const a of t.pavimentos.flatMap(p => p.aptos)) { const n = numeroDoApto(a); porNumero.set(n, (porNumero.get(n) ?? 0) + 1) }
      for (const p of t.pavimentos) {
        const marcados = p.aptos.filter(a => set.has(a.id))
        if (!marcados.length) continue
        if (marcados.length === p.aptos.length && p.numero != null) rotulos.push(`${p.numero}º`)
        else rotulos.push(...marcados.map(a => porNumero.get(numeroDoApto(a)) === 1 ? String(numeroDoApto(a)) : a.nome))
      }
    }
    if (rotulos.length) blocos.push((torres.length > 1 ? nomeCurtoTorre(t) + ' ' : '') + comprimir(rotulos))
  }
  return blocos.join('; ')
}

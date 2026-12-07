export const brl = v => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const num = (v, casas = 2) => (v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })

// CSV com ';' (padrão do Excel em português). Aceita aspas.
export function lerCSV(texto) {
  texto = texto.replace(/^\uFEFF/, '')
  const sep = texto.split(/\r?\n/)[0].includes(';') ? ';' : ','
  const linhas = []
  let campo = '', linha = [], aspas = false
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++ }
      else if (c === '"') aspas = false
      else campo += c
    } else if (c === '"') aspas = true
    else if (c === sep) { linha.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++
      linha.push(campo); campo = ''
      if (linha.some(x => x !== '')) linhas.push(linha)
      linha = []
    } else campo += c
  }
  linha.push(campo)
  if (linha.some(x => x !== '')) linhas.push(linha)
  const [cab, ...resto] = linhas
  const chaves = cab.map(h => h.trim().toLowerCase())
  return resto.map(l => Object.fromEntries(chaves.map((k, i) => [k, (l[i] ?? '').trim()])))
}

// "1.234,56" ou "1234.56" → 1234.56
export function paraNumero(s) {
  if (typeof s === 'number') return s
  if (!s) return null
  s = String(s).trim()
  if (/,\d{1,3}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export const NIVEIS = { apto: 'Apto', pavimento: 'Pavimento', torre: 'Torre', verba: 'Verba' }

// Lê arquivo de texto em UTF-8; se não for, usa a codificação do Excel/LG em português (Windows-1252)
export async function lerTexto(arquivo) {
  const bytes = await arquivo.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('windows-1252').decode(bytes) }
}

// "13/03/2013" → "2013-03-13"
export const dataISO = s => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((s || '').trim())
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

// Baixa um CSV no padrão do Excel em português (';', vírgula decimal, com BOM para os acentos)
export function baixarCSV(nome, cabecalho, linhas) {
  const cel = v => {
    if (v == null) return ''
    if (typeof v === 'number') return String(v).replace('.', ',')
    const s = String(v)
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const texto = [cabecalho, ...linhas].map(l => l.map(cel).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: nome })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

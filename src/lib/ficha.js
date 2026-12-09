// Ficha de papel para a obra anotar as tarefas no mesmo formato da tela "Lote".
// Abre uma janela com a ficha (A4 deitado) e a lista de códigos dos serviços, e chama a impressão.

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const NIVEL = { apto: 'apto', pavimento: 'pav', torre: 'torre', verba: 'verba' }

export function imprimirFicha({ obra, servicos, arvore, linhas = 16 }) {
  const torres = arvore.torres.map(t => t.nome.replace(/^torre\s+/i, '')).join(' / ')
  const nomeTorre = id => arvore.torres.find(t => t.id === id)?.nome.replace(/^torre\s+/i, '') ?? '?'
  const lista = servicos.filter(s => s.tarefas.length)
    .sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '', 'pt-BR', { numeric: true }) || a.descricao.localeCompare(b.descricao))
  const vazias = Array.from({ length: linhas }, (_, i) => `<tr><td class="n">${i + 1}</td>${'<td></td>'.repeat(10)}</tr>`).join('')
  const codigos = lista.map(s => `<tr><td class="cod">${esc(s.codigo)}</td><td>${esc(s.descricao)}</td><td>${NIVEL[s.nivel]}</td>` +
    `<td>${s.torres ? esc(s.torres.map(nomeTorre).join(', ')) : ''}</td></tr>`).join('')

  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha de tarefas · ${esc(obra.nome)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 10pt; color: #000; margin: 0; }
  h1 { font-size: 15pt; margin: 0 0 4mm; }
  h2 { font-size: 12pt; margin: 0 0 3mm; }
  .cab { display: flex; gap: 6mm; margin-bottom: 3mm; }
  .cab div { flex: 1; border-bottom: 1px solid #000; padding: 4mm 0 1mm; }
  .equipe { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 6mm; margin-bottom: 4mm; }
  .equipe div { border-bottom: 1px solid #000; height: 7mm; font-size: 8pt; padding-top: 1mm; color: #555; }
  table { width: 100%; border-collapse: collapse; }
  .ficha th, .ficha td { border: 1px solid #000; padding: 1mm 1.5mm; height: 8.2mm; vertical-align: top; }
  .ficha th { background: #eee; font-size: 8.5pt; height: auto; text-align: left; }
  .n { width: 7mm; text-align: center; color: #555; }
  .legenda { font-size: 8pt; margin-top: 3mm; line-height: 1.45; }
  .quebra { page-break-before: always; }
  .codigos { columns: 2; column-gap: 8mm; }
  .codigos table { font-size: 8pt; }
  .codigos td, .codigos th { border-bottom: 1px solid #ccc; padding: .6mm 1mm; text-align: left; vertical-align: top; }
  .cod { white-space: nowrap; font-weight: bold; }
  @media screen { body { padding: 10mm; } }
</style></head><body>
  <h1>Ficha de tarefas · ${esc(obra.nome)}</h1>
  <div class="cab"><div>Período: ____/____ a ____/____/______</div><div>Líder: </div><div>Torres: ${esc(torres)}</div></div>
  <div class="equipe">${Array.from({ length: 6 }, (_, i) => `<div>Equipe ${i + 1}: nome e matrícula</div>`).join('')}</div>
  <table class="ficha">
    <thead><tr><th class="n">Nº</th><th style="width:14mm">Dia</th><th style="width:15mm">Início</th><th style="width:15mm">Fim</th><th style="width:12mm">Tipo</th>
      <th style="width:20mm">Código</th><th>Serviço</th><th style="width:14mm">Torre</th><th style="width:40mm">Locais</th>
      <th style="width:12mm">%</th><th style="width:44mm">Quem não estava / observação</th></tr></thead>
    <tbody>${vazias}</tbody>
  </table>
  <p class="legenda">
    <b>Tipo:</b> T = tarefa (pago pela tabela) · R = retrabalho (escreva a causa) · A = adicional fora da tabela (escreva o que foi feito) · I = improdutivo (chuva, treinamento… escreva o motivo).<br>
    <b>Locais:</b> pavimentos "5 a 8" ou "5, 7" · aptos "501 a 504" ou o andar inteiro "5º" · área comum pelo nome ("subsolo").
    <b>%:</b> quanto do serviço foi feito em cada local (100, 75, 60, 50, 40, 25…).
    <b>Dia:</b> anote em cada linha (dá para usar a mesma ficha a semana toda).
    <b>Horário:</b> seg a qui 7:00–17:00, sex 7:00–16:00, almoço 12:00–13:12; anote o que passar disso.
  </p>
  <div class="quebra"></div>
  <h2>Códigos dos serviços · ${esc(obra.nome)}</h2>
  <div class="codigos"><table>
    <thead><tr><th>Código</th><th>Serviço</th><th>Por</th><th>Torres</th></tr></thead>
    <tbody>${codigos || '<tr><td colspan="4">Esta obra ainda não tem tabela de preços.</td></tr>'}</tbody>
  </table></div>
  <script>window.onload = () => setTimeout(() => window.print(), 200)</script>
</body></html>`

  const janela = window.open('', '_blank')
  if (!janela) { alert('O navegador bloqueou a janela da ficha. Libere as janelas deste site e tente de novo.'); return }
  janela.document.open()
  janela.document.write(html)
  janela.document.close()
}

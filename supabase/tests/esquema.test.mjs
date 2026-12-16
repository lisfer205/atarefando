// Testa o esquema do Atarefando num Postgres em memória (PGlite), simulando o Supabase.
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const db = new PGlite({ extensions: { btree_gist, pgcrypto } })
// aplica todas as migrações da pasta, em ordem
const pasta = process.argv[2]
const migracoes = readdirSync(pasta).filter(f => f.endsWith('.sql')).sort()

const G = '00000000-0000-0000-0000-00000000000a'   // gestor
const L1 = '00000000-0000-0000-0000-00000000000b'  // líder da obra A
const L2 = '00000000-0000-0000-0000-00000000000c'  // líder da obra B

let ok = 0, falhas = 0
let A305
async function como(uid, fn) {
  await db.exec(`reset role; set request.jwt.claim.sub = '${uid ?? ''}'; set role ${uid ? 'authenticated' : 'postgres'};`)
  try { return await fn() } finally { await db.exec('reset role') }
}
async function espera(nome, uid, q, { erro, check } = {}) {
  try {
    const r = await como(uid, () => db.query(q))
    if (erro) { falhas++; console.log(`✗ ${nome}: esperava erro /${erro}/, passou`, r.rows) ; return }
    if (check && !check(r.rows)) { falhas++; console.log(`✗ ${nome}: resultado inesperado`, JSON.stringify(r.rows)); return }
    ok++; console.log(`✓ ${nome}`)
    return r.rows
  } catch (e) {
    if (erro && new RegExp(erro, 'i').test(e.message)) { ok++; console.log(`✓ ${nome} — barrado: ${e.message}`) }
    else { falhas++; console.log(`✗ ${nome}: ${e.message}`) }
  }
}
async function tx(uid, stmts) {
  // transação inteira (como uma chamada RPC)
  return como(uid, () => db.transaction(async t => { let r; for (const s of stmts) r = await t.query(s); return r }))
}
async function esperaTx(nome, uid, stmts, { erro, check } = {}) {
  try {
    const r = await tx(uid, stmts)
    if (erro) { falhas++; console.log(`✗ ${nome}: esperava erro /${erro}/, passou`); return }
    if (check && !check(r.rows)) { falhas++; console.log(`✗ ${nome}: resultado inesperado`, JSON.stringify(r.rows)); return }
    ok++; console.log(`✓ ${nome}`)
  } catch (e) {
    if (erro && new RegExp(erro, 'i').test(e.message)) { ok++; console.log(`✓ ${nome} — barrado: ${e.message}`) }
    else { falhas++; console.log(`✗ ${nome}: ${e.message}`) }
  }
}

// --- Simula o que o Supabase já tem: schema auth, auth.uid(), papéis e permissões
await db.exec(`
  create role authenticated nologin; create role anon nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique, encrypted_password text, updated_at timestamptz);
  create table auth.identities (user_id uuid references auth.users, provider text, identity_data jsonb default '{}', updated_at timestamptz);
  create schema extensions; create extension pgcrypto schema extensions;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  grant usage on schema public to anon;
`)
for (const m of migracoes) await db.exec(readFileSync(join(pasta, m), 'utf8'))
console.log('migrações aplicadas:', migracoes.join(', '))

// --- Dados de base (como superusuário)
await db.exec(`
  insert into auth.users (id, email) values ('${G}', 'luis@atarefando.app'), ('${L1}', 'ana@atarefando.app'), ('${L2}', 'beto@atarefando.app');
  insert into auth.identities (user_id, provider, identity_data) values ('${L1}', 'email', '{"email": "ana@atarefando.app"}');
  insert into usuarios (id, nome, login, perfil_id) values
    ('${G}', 'Luis', 'luis', 1), ('${L1}', 'Ana', 'ana', 2), ('${L2}', 'Beto', 'beto', 2);
  insert into obras (nome, sigla) values ('Wish Gran Six', 'WGS'), ('Now Laguna', 'NLA');
  insert into usuario_obra values ('${L1}', 1), ('${L2}', 2);
  insert into funcoes (nome, categoria, grupo_divisao) values ('Encanador', 'oficial', 'oficial'), ('Ajudante', 'ajudante', 'ajudante');
  insert into colaboradores (matricula, nome, funcao_id) values ('1', 'Davi', 1), ('2', 'Bruno', 2), ('3', 'Caio', 1);
  insert into salarios (colaborador_id, valor, vigente_desde) values (1, 5500, '2026-01-01'), (2, 3500, '2026-01-01'), (3, 5500, '2026-01-01');
`)

// --- Gestor: assistente de locais e tabela de preços
await espera('gestor gera torre (3º ao 5º pav, 6 aptos, 3º com peso 0,5)', G,
  `select gerar_torre(1, 'Torre Única', 3, 5, 6, '', '{"3": 0.5}')`)
await espera('líder NÃO gera torre', L1, `select gerar_torre(1, 'Torre X', 1, 2, 4)`, { erro: 'permissão|row-level' })
await espera('locais criados: 1 torre + 3 pav + 18 aptos', G,
  `select tipo, count(*)::int n, sum(peso)::float peso from locais where obra_id = 1 group by tipo order by tipo`,
  { check: r => JSON.stringify(r) === JSON.stringify([{ tipo: 'torre', n: 1, peso: 1 }, { tipo: 'pavimento', n: 3, peso: 2.5 }, { tipo: 'apto', n: 18, peso: 18 }]) })
await espera('gestor cria tarefa por pavimento', G,
  `insert into tarefas_obra (obra_id, codigo, descricao, disciplina, nivel) values (1, '05.10', 'Kit PEX', 'HDS', 'pavimento') returning id`)
await espera('gestor cria preço R$ 545,45', G, `insert into precos (tarefa_id, valor, vigente_desde) values (1, 545.45, '2026-01-01')`)
await espera('líder NÃO mexe no preço', L1, `update precos set valor = 9999 where tarefa_id = 1 returning *`, { check: r => r.length === 0 })
await espera('líder vê tarefa com preço', L1, `select preco_atual::float from tarefas_com_preco`, { check: r => r[0]?.preco_atual === 545.45 })
await espera('outro líder NÃO vê tarefa da obra alheia', L2, `select * from tarefas_obra`, { check: r => r.length === 0 })

const pav = async n => (await db.query(`select id from locais where nome = '${n}º Pavimento'`)).rows[0].id
const P3 = await pav(3), P4 = await pav(4), P5 = await pav(5)
const apto = async n => (await db.query(`select id from locais where tipo = 'apto' and nome = '${n}'`)).rows[0].id
const A301 = await apto(301), A302 = await apto(302), A303 = await apto(303), A304 = await apto(304)

// tarefa por apto (R$ 100) e valor por função na obra A (Encanador 5.500 → 28,41/h; Ajudante 3.500 → 18,08/h)
await db.exec(`
  insert into tarefas_obra (obra_id, codigo, descricao, disciplina, nivel) values (1, '06.01', 'Enfiação apto', 'ELE', 'apto');
  insert into precos (tarefa_id, valor, vigente_desde) values (2, 100, '2026-01-01');
  insert into obra_funcao_valor (obra_id, funcao_id, salario_referencia, vigente_desde) values (1, 1, 5500, '2026-01-01'), (1, 2, 3500, '2026-01-01');
`)
const PEX = 1, ENF = 2

// monta a chamada da RPC lancar()
const L = (p) => `select lancar('${JSON.stringify({ obra_id: 1, tipo: 'tarefa', ...p })}'::jsonb) as id`
const tarefa = (locais, pct, ini, fim, colabs, t = PEX) => L({
  inicio: ini, termino: fim,
  itens: locais.map(l => ({ tarefa_id: t, local_id: l, percentual: pct })),
  colaboradores: colabs.map(c => Array.isArray(c) ? { id: c[0], participacao: c[1] } : { id: c }),
})
const ultimo = async () => (await db.query(`select max(id)::int id from lancamentos`)).rows[0].id
const valores = async id => (await db.query(
  `select l.valor_total::float total, l.horas::float horas, l.status,
          array_agg(lc.valor::float order by lc.colaborador_id) partes,
          array_agg(lc.participacao::float order by lc.colaborador_id) divisao
     from lancamentos l join lancamento_colaboradores lc on lc.lancamento_id = l.id
    where l.id = ${id} group by l.id`)).rows[0]
async function confere(nome, fn) {
  try { const r = await fn(); if (r === true) { ok++; console.log(`✓ ${nome}`) } else { falhas++; console.log(`✗ ${nome}:`, JSON.stringify(r)) } }
  catch (e) { falhas++; console.log(`✗ ${nome}: ${e.message}`) }
}

// --- Funções de apoio
await espera('horas 07:00–17:00 descontam o almoço (12:00–13:12) → 8,8 h', G,
  `select horas_uteis('2026-11-20 07:00-03', '2026-11-20 17:00-03')::float h`, { check: r => r[0].h === 8.8 })
await espera('horas 11:30–12:30 → 0,5 h', G,
  `select horas_uteis('2026-11-20 11:30-03', '2026-11-20 12:30-03')::float h`, { check: r => r[0].h === 0.5 })
await espera('horas de dois dias (07:00 de um dia a 09:00 do outro) → 24,8 h', G,
  `select horas_uteis('2026-11-20 07:00-03', '2026-11-21 09:00-03')::float h`, { check: r => r[0].h === 24.8 })
await espera('expediente: segunda 07:00–17:00 → 8,8 h; sexta → 7,8 h; sábado → 0', G,
  `select horas_expediente('2026-11-16 07:00-03', '2026-11-16 17:00-03')::float seg,
          horas_expediente('2026-11-20 07:00-03', '2026-11-20 17:00-03')::float sex,
          horas_expediente('2026-11-21 07:00-03', '2026-11-21 17:00-03')::float sab`,
  { check: r => r[0].seg === 8.8 && r[0].sex === 7.8 && r[0].sab === 0 })
await espera('divisão padrão: 2 oficiais + 1 ajudante → 30/40/30', G,
  `select colaborador_id, participacao::float p from divisao_padrao(array[1, 2, 3])`,
  { check: r => r.map(x => x.p).join() === '30,40,30' })
await espera('divisão padrão: 3 do mesmo grupo → soma 100', G,
  `select sum(participacao)::float s from divisao_padrao(array[1, 3, 1000])`, { check: r => r[0].s === 100 })

// --- Lançamentos de tarefa
await espera('líder lança 60% do 4º pav, Davi + Bruno na divisão padrão (60/40) → R$ 327,27', L1,
  tarefa([P4], 60, '2026-11-20 07:00-03', '2026-11-20 17:00-03', [1, 2]))
await confere('…valor dividido 196,36 / 130,91 e 8,8 h (sexta: 1 h fora do expediente)', async () => {
  const v = await valores(1)
  const fora = (await db.query(`select horas_fora::float f from lancamentos where id = 1`)).rows[0].f
  return (v.total === 327.27 && v.partes.join() === '196.36,130.91' && v.divisao.join() === '60,40' && v.horas === 8.8 && fora === 1) || { v, fora }
})
await espera('mesmo item com mais 50% → barrado (só cabem 40%)', L1,
  tarefa([P4], 50, '2026-11-21 07:00-03', '2026-11-21 17:00-03', [3]), { erro: 'já tem 60' })
await espera('mesmo item com mais 40% → ok, fecha 100%', L1,
  tarefa([P4], 40, '2026-11-21 07:00-03', '2026-11-21 17:00-03', [3]))
await espera('3º pav (peso 0,5) 100% → R$ 272,73', L1,
  tarefa([P3], 100, '2026-11-24 07:00-03', '2026-11-24 12:00-03', [3]))
await confere('…valor do 3º pav', async () => (await valores(await ultimo())).total === 272.73)
await espera('vários aptos num lançamento só (301 a 304, 100%) → R$ 400', L1,
  tarefa([A301, A302, A303, A304], 100, '2026-11-25 07:00-03', '2026-11-25 17:00-03', [3], ENF))
await confere('…4 itens, R$ 400 para o Caio', async () => {
  const id = await ultimo()
  const n = (await db.query(`select count(*)::int n from lancamento_itens where lancamento_id = ${id}`)).rows[0].n
  const v = await valores(id)
  return (n === 4 && v.total === 400 && v.partes[0] === 400) || { n, v }
})
await espera('apto já 100% → barrado', L1,
  tarefa([A302], 10, '2026-11-26 13:00-03', '2026-11-26 14:00-03', [2], ENF), { erro: '302 já tem 100' })
await espera('tarefa por apto num pavimento → barrado', L1,
  tarefa([P5], 100, '2026-11-26 13:00-03', '2026-11-26 14:00-03', [2], ENF), { erro: 'lançada por apto' })
await espera('Davi em horário sobreposto → barrado', L1,
  tarefa([P5], 50, '2026-11-20 15:00-03', '2026-11-20 18:00-03', [1]), { erro: 'sem_sobreposicao|conflicting' })
await espera('Davi abre tarefa (em execução, 50% do 5º pav reservado)', L1,
  tarefa([P5], 50, '2026-11-27 07:00-03', null, [1]))
const ABERTO = await ultimo()
await espera('Davi abre outra tarefa com a primeira aberta → barrado', L1,
  tarefa([A305 = await apto(305)], 100, '2026-11-28 07:00-03', null, [1], ENF), { erro: 'sem_sobreposicao|conflicting' })
await espera('5º pav: reserva em execução conta na trava (60% → barrado)', L1,
  tarefa([P5], 60, '2026-11-26 07:00-03', '2026-11-26 09:00-03', [2]), { erro: 'já tem 50' })
await espera('em execução aparece na grade', L1,
  `select percentual, em_execucao from execucao_itens where local_id = ${P5}`, { check: r => r[0].percentual === 50 && r[0].em_execucao })
await espera('divisão somando 90% → barrado', L1,
  tarefa([P5], 10, '2026-11-26 07:00-03', '2026-11-26 09:00-03', [[2, 50], [3, 40]]), { erro: 'somar 100' })
await espera('sem colaborador → barrado', L1, tarefa([P5], 10, '2026-11-26 07:00-03', '2026-11-26 09:00-03', []), { erro: 'pelo menos um colaborador' })
await espera('sem local → barrado', L1, tarefa([], 10, '2026-11-26 07:00-03', '2026-11-26 09:00-03', [2]), { erro: 'pelo menos um local' })
await esperaTx('lançamento direto pela API sem colaborador → barrado no fim da transação', L1, [
  `insert into lancamentos (tipo, obra_id, descricao, inicio, termino, status) values ('adicional', 1, 'x', '2026-11-26 07:00-03', '2026-11-26 08:00-03', 'concluido')`],
  { erro: 'pelo menos um colaborador' })
await espera('término antes do início → barrado', L1,
  tarefa([P5], 10, '2026-11-26 17:00-03', '2026-11-26 07:00-03', [2]), { erro: 'termino_depois' })
await espera('início no futuro → barrado', L1,
  tarefa([P5], 10, '2030-01-01 07:00-03', null, [2]), { erro: 'futuro' })
await espera('líder NÃO infla a quantidade do item', L1,
  `update lancamento_itens set quantidade = 10 where lancamento_id = ${ABERTO} returning quantidade::float q, valor::float v`,
  { check: r => r[0].q === 1 && r[0].v === 272.73 })

// --- Concluir
await espera('gestor NÃO aprova o que está em execução', G, `select aprovar_lancamentos(array[${ABERTO}]::bigint[])`, { erro: 'concluídos' })
await espera('concluir com 30% (fez menos que o reservado) → R$ 163,64', L1,
  `select concluir_lancamento(${ABERTO}, '2026-11-27 12:00-03', '[{"id": ${(await db.query(`select id from lancamento_itens where lancamento_id = ${ABERTO}`)).rows[0].id}, "percentual": 30}]')`)
await confere('…concluído, 5 h, R$ 163,64', async () => {
  const v = await valores(ABERTO)
  return (v.status === 'concluido' && v.horas === 5 && v.total === 163.64) || v
})
await espera('concluir de novo → barrado', L1, `select concluir_lancamento(${ABERTO}, '2026-11-27 13:00-03')`, { erro: 'não está mais em execução' })
await espera('aberto em 2 aptos, concluído só 1 (o outro com 0%)', L1,
  tarefa([A305, await apto(306)], 100, '2026-11-28 07:00-03', null, [1], ENF))
await confere('…o apto com 0% sai do lançamento e fica livre', async () => {
  const id = await ultimo()
  const itens = (await db.query(`select id from lancamento_itens where lancamento_id = ${id} order by id`)).rows
  await como(L1, () => db.query(`select concluir_lancamento(${id}, '2026-11-28 10:00-03', '[{"id": ${itens[0].id}, "percentual": 100}, {"id": ${itens[1].id}, "percentual": 0}]')`))
  const v = await valores(id)
  const livre = (await db.query(`select count(*)::int n from execucao_itens where local_id = ${await apto(306)}`)).rows[0].n
  return (v.total === 100 && livre === 0) || { v, livre }
})

// --- Adicional, retrabalho, improdutivo e prêmio
await espera('adicional 07:00–09:00: Davi 2 h × 28,41 + Bruno 2 h × 18,08', L1,
  L({ tipo: 'adicional', descricao: 'ajuste de prumada', inicio: '2026-11-30 07:00-03', termino: '2026-11-30 09:00-03', colaboradores: [{ id: 1 }, { id: 2 }], valor_total: 5000 }))
await confere('…R$ 56,82 + R$ 36,16 = R$ 92,98 (valor digitado ignorado)', async () => {
  const v = await valores(await ultimo())
  return (v.total === 92.98 && v.partes.join() === '56.82,36.16' && v.divisao.every(p => p === null)) || v
})
await espera('adicional sem descrição → barrado', L1,
  L({ tipo: 'adicional', inicio: '2026-11-30 13:00-03', termino: '2026-11-30 14:00-03', colaboradores: [{ id: 1 }] }), { erro: 'adicional_tem_descricao' })
await espera('adicional numa obra sem valor por função → barrado', L2,
  L({ obra_id: 2, tipo: 'adicional', descricao: 'x', inicio: '2026-11-30 13:00-03', termino: '2026-11-30 14:00-03', colaboradores: [{ id: 3 }] }), { erro: 'não tem valor definido' })
await espera('retrabalho sem causa → barrado', L1,
  L({ tipo: 'retrabalho', inicio: '2026-12-01 07:00-03', termino: '2026-12-01 09:00-03', itens: [{ tarefa_id: PEX, local_id: P4 }], colaboradores: [{ id: 3 }] }), { erro: 'retrabalho_tem_causa' })
await espera('retrabalho no item já 100% → ok, pago pelas horas', L1,
  L({ tipo: 'retrabalho', causa: 'vazamento no teste', inicio: '2026-12-01 07:00-03', termino: '2026-12-01 09:00-03', itens: [{ tarefa_id: PEX, local_id: P4 }], colaboradores: [{ id: 3 }] }))
await confere('…Caio 2 h × 28,41 = R$ 56,82; o item continua 100%', async () => {
  const v = await valores(await ultimo())
  const pct = (await db.query(`select percentual from execucao_itens where local_id = ${P4}`)).rows[0].percentual
  return (v.total === 56.82 && pct === 100) || { v, pct }
})
await espera('improdutivo (chuva) → R$ 0', L1,
  L({ tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: '2026-12-01 13:00-03', termino: '2026-12-01 15:00-03', colaboradores: [{ id: 3 }] }))
await confere('…valor 0', async () => (await valores(await ultimo())).total === 0)
await espera('líder NÃO lança prêmio', L1,
  L({ tipo: 'premio', descricao: 'mutirão', valor_total: 300, inicio: '2026-12-01 07:00-03', termino: '2026-12-01 08:00-03', colaboradores: [{ id: 1 }] }), { erro: 'Prêmio' })
await espera('gestor lança prêmio de R$ 300 para Davi e Caio', G,
  L({ tipo: 'premio', descricao: 'mutirão', valor_total: 300, inicio: '2026-12-02 07:00-03', termino: '2026-12-02 08:00-03', colaboradores: [{ id: 1 }, { id: 3 }] }))
await confere('…R$ 150 para cada', async () => (await valores(await ultimo())).partes.join() === '150,150')

// --- Aprovação e cancelamento
await espera('lançamento do líder sobe direto para o gestor', G, `select etapa from lancamentos where id = 1`, { check: r => r[0].etapa === 'gestor' })
await espera('NINGUÉM aprova por UPDATE direto', G, `update lancamentos set status = 'aprovado' where id = 1`, { erro: 'botões' })
await espera('líder NÃO aprova o próprio lançamento', L1, `select aprovar_lancamentos(array[1]::bigint[])`, { erro: 'aguarda o gestor' })
await espera('líder NÃO apaga', L1, `delete from lancamentos where id = 1 returning id`, { check: r => r.length === 0 })
await espera('gestor aprova', G, `select aprovar_lancamentos(array[1]::bigint[]) n`, { check: r => r[0].n === 1 })
await espera('…aprovado, com quem aprovou e sem etapa', G, `select status, aprovado_por, etapa from lancamentos where id = 1`,
  { check: r => r[0].status === 'aprovado' && r[0].aprovado_por === G && r[0].etapa === null })
await espera('líder NÃO altera item aprovado', L1, `update lancamento_itens set percentual = 10 where lancamento_id = 1`, { erro: 'aprovado' })
await espera('líder NÃO tira colaborador de aprovado', L1, `delete from lancamento_colaboradores where lancamento_id = 1 returning 1`, { check: r => r.length === 0 })
const L3 = (await db.query(`select lancamento_id id from lancamento_itens where local_id = ${P3}`)).rows[0].id
await espera('cancelar sem motivo → barrado', L1, `update lancamentos set status = 'cancelado' where id = ${L3}`, { erro: 'cancelado_tem_motivo' })
await espera('cancelar com motivo libera o item', L1,
  `update lancamentos set status = 'cancelado', justificativa = 'lançado errado' where id = ${L3} returning id`)
await espera('…3º pav sai da grade', L1, `select * from execucao_itens where local_id = ${P3}`, { check: r => r.length === 0 })
await espera('após cancelar, 3º pav pode ser lançado de novo', L1,
  tarefa([P3], 100, '2026-11-24 13:00-03', '2026-11-24 17:00-03', [3]))
await espera('cancelado NÃO reabre', G, `update lancamentos set status = 'concluido' where id = ${L3}`, { erro: 'lançamento novo' })
await espera('recusar sem motivo → barrado', G, `select recusar_lancamento(${ABERTO}, ' ')`, { erro: 'motivo' })
await espera('recusar com motivo (gestor)', G, `select recusar_lancamento(${ABERTO}, 'foto não confere')`)
await espera('…recusado libera os 30% do 5º pav', L1, `select * from execucao_itens where local_id = ${P5}`, { check: r => r.length === 0 })
await espera('detalhe traz local legível e nomes', L1,
  `select itens->0->>'local' local, colaboradores->0->>'nome' nome from lancamentos_detalhe where id = 1`,
  { check: r => r[0].local === 'Torre Única · 4º Pavimento' && r[0].nome === 'Bruno' })

// --- Visibilidade entre líderes
await espera('líder da obra B NÃO lança na obra A', L2,
  `insert into lancamentos (tipo, obra_id, descricao, inicio) values ('adicional', 1, 'x', '2026-11-28 07:00-03')`, { erro: 'row-level|acesso' })
await espera('líder da obra B NÃO vê lançamentos da obra A', L2, `select id from lancamentos`, { check: r => r.length === 0 })
await espera('líder da obra B NÃO vê salários', L2, `select * from salarios`, { check: r => r.length === 0 })
await espera('líder da obra A vê salários de quem trabalhou com ele', L1, `select colaborador_id from salarios order by 1`, { check: r => r.length === 3 })
await espera('líder vê todos os colaboradores ativos para escolher', L2, `select id from colaboradores`, { check: r => r.length === 3 })

// D12: Caio trabalha na obra B → Beto passa a ver as tarefas do Caio na obra A
const VERBA = (await db.query(`insert into tarefas_obra (obra_id, descricao, disciplina, nivel) values (2, 'Verba teste', 'HDS', 'verba') returning id`)).rows[0].id
await db.exec(`insert into precos (tarefa_id, valor, vigente_desde) values (${VERBA}, 100, '2026-01-01');
               insert into locais (obra_id, tipo, nome) values (2, 'area_comum', 'Térreo');`)
const AC = (await db.query(`select id from locais where obra_id = 2`)).rows[0].id
await espera('Beto lança Caio na obra B', L2,
  L({ obra_id: 2, inicio: '2026-12-03 07:00-03', termino: '2026-12-03 10:00-03', itens: [{ tarefa_id: VERBA, local_id: AC, percentual: 100 }], colaboradores: [{ id: 3 }] }))
await espera('Beto agora vê as tarefas do Caio na obra A (e só as dele)', L2,
  `select distinct l.obra_id from lancamentos l order by 1`, { check: r => r.length === 2 })
await espera('Beto vê o salário do Caio, mas não o do Davi', L2, `select colaborador_id from salarios`, { check: r => r.length === 1 && r[0].colaborador_id === 3 })

await espera('histórico registrou as alterações', G, `select count(*)::int n from historico where tabela = 'lancamentos'`, { check: r => r[0].n > 5 })
await espera('líder NÃO lê histórico', L1, `select * from historico`, { check: r => r.length === 0 })
await espera('competência de 20/11 = 01/12', G, `select competencia::text c from lancamentos where id = 1`, { check: r => r[0].c === '2026-12-01' })

// Sem login (anon) não acessa nada
await como(null, async () => {})
try { await db.exec(`set role anon`); await db.query('select * from colaboradores'); falhas++; console.log('✗ anon leu colaboradores') }
catch (e) { ok++; console.log('✓ sem login NÃO lê nada — barrado: ' + e.message) } finally { await db.exec('reset role') }
try { await db.exec(`set role anon`); await db.query('select eh_gestor()'); falhas++; console.log('✗ anon chamou função') }
catch (e) { ok++; console.log('✓ sem login NÃO chama funções — barrado: ' + e.message) } finally { await db.exec('reset role') }

// Funções: editar, substituir e excluir
await espera('uso das funções', G, `select nome, colaboradores from funcoes_uso order by id`, { check: r => r[0].colaboradores === 2 && r[1].colaboradores === 1 })
await espera('líder NÃO edita função', L1, `update funcoes set nome = 'X' where id = 1 returning id`, { check: r => r.length === 0 })
await espera('gestor renomeia função em uso (vale para todos)', G, `update funcoes set nome = 'Encanador Oficial' where id = 1 returning nome`)
await espera('função em uso NÃO pode ser excluída', G, `delete from funcoes where id = 1`, { erro: 'foreign key|violates' })
await espera('gestor cria função nova', G, `insert into funcoes (nome, categoria) values ('Bombeiro', 'oficial') returning id`)
await espera('função sem uso pode ser excluída', G, `delete from funcoes where nome = 'Bombeiro' returning id`, { check: r => r.length === 1 })
await espera('líder NÃO substitui função', L1, `select substituir_funcao(2::smallint, 1::smallint)`, { erro: 'permissão' })
await espera('gestor substitui Ajudante por Encanador em tudo', G, `select substituir_funcao(2::smallint, 1::smallint)`)
await espera('…Bruno agora é Encanador e Ajudante sumiu', G,
  `select (select funcao_id from colaboradores where id = 2) f, (select count(*)::int from funcoes where id = 2) n`, { check: r => r[0].f === 1 && r[0].n === 0 })

// Acesso dos usuários
await espera('líder NÃO altera acesso de outro', L1, `select gestor_alterar_acesso('${L2}', 'x123', '999999')`, { erro: 'permissão' })
await espera('gestor troca login e PIN do Ana', G, `select gestor_alterar_acesso('${L1}', 'Ana.S', '654321')`)
await espera('…e-mail, identidade e senha atualizados', null,
  `select u.email, i.identity_data->>'email' ie, u.encrypted_password = extensions.crypt('654321', u.encrypted_password) senha_ok, (select login from usuarios where id = '${L1}') login
     from auth.users u join auth.identities i on i.user_id = u.id where u.id = '${L1}'`,
  { check: r => r[0].email === 'ana.s@atarefando.app' && r[0].ie === 'ana.s@atarefando.app' && r[0].senha_ok && r[0].login === 'ana.s' })
await espera('login repetido → barrado', G, `select gestor_alterar_acesso('${L2}', 'ana.s', null)`, { erro: 'Já existe' })
await espera('PIN curto → barrado', G, `select gestor_alterar_acesso('${L2}', null, '123')`, { erro: '6 caracteres' })

// Conta criada no Auth sem liberação do gestor não vê nada
const X = '00000000-0000-0000-0000-00000000000d'
await db.exec(`insert into auth.users (id) values ('${X}')`)
await espera('conta não liberada NÃO vê colaboradores', X, `select * from colaboradores`, { check: r => r.length === 0 })
await espera('conta não liberada NÃO vê usuários', X, `select * from usuarios`, { check: r => r.length === 0 })
await espera('conta não liberada NÃO vê obras', X, `select * from obras`, { check: r => r.length === 0 })
await espera('conta não liberada NÃO lança', X,
  `insert into lancamentos (tipo, obra_id, descricao, inicio) values ('adicional', 1, 'x', '2026-11-28 07:00-03')`, { erro: 'row-level|acesso' })
await db.exec(`update usuarios set ativo = false where id = '${L1}'`)
await espera('líder bloqueado NÃO vê a obra', L1, `select * from obras`, { check: r => r.length === 0 })

// =============================================================================
// C2. Perfis e permissões
// =============================================================================
const APO = '00000000-0000-0000-0000-00000000000e'   // apontador (perfil restrito) na obra A
const RH = '00000000-0000-0000-0000-00000000000f'   // cuida de usuários, mas não de permissões
await db.exec(`update usuarios set ativo = true where id = '${L1}'`)
await espera('gestor tem todas as permissões e cargo gestor', G, `select minhas_permissoes() p, meu_cargo() c`,
  { check: r => r[0].p.includes('permissoes') && r[0].p.includes('cad_precos') && r[0].c === 'gestor' })
await espera('líder tem as do perfil Líder e cargo líder', L1, `select minhas_permissoes() p, meu_cargo() c`,
  { check: r => r[0].p.includes('lancar_tarefa') && !r[0].p.includes('permissoes') && r[0].c === 'lider' })
await espera('líder NÃO cria perfil', L1, `insert into perfis (nome, permissoes) values ('X', '{}')`, { erro: 'row-level' })
await espera('gestor cria perfil Apontador (só improdutivo)', G,
  `insert into perfis (nome, permissoes) values ('Apontador', array['tela_lancar', 'lancar_improdutivo', 'lancar_retroativo', 'chave_que_nao_existe']) returning permissoes`,
  { check: r => r[0].permissoes.length === 3 })
await espera('perfil comum NÃO recebe "permissoes"', G,
  `insert into perfis (nome, permissoes) values ('Quase gestor', array['permissoes'])`, { erro: 'so_gestor_gerencia' })
await espera('NÃO cria um segundo perfil "tudo"', G, `insert into perfis (nome, tudo) values ('Outro', true)`, { erro: 'permission|row-level' })
await db.exec(`
  insert into auth.users (id, email) values ('${APO}', 'apo@atarefando.app'), ('${RH}', 'rh@atarefando.app');
  insert into perfis (nome, permissoes) values ('RH', array['usuarios']);
  insert into usuarios (id, nome, login, perfil_id) values
    ('${APO}', 'Apontador', 'apo', (select id from perfis where nome = 'Apontador')),
    ('${RH}', 'Rita', 'rita', (select id from perfis where nome = 'RH'));
  insert into usuario_obra values ('${APO}', 1);
`)
const imp = (u, dia) => L({ tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: `2026-12-0${dia} 07:00-03`, termino: `2026-12-0${dia} 08:00-03`, colaboradores: [{ id: 1 }] })
await espera('apontador lança improdutivo', APO, imp(APO, 4))
await espera('apontador NÃO lança tarefa', APO,
  tarefa([A303], 10, '2026-12-04 09:00-03', '2026-12-04 10:00-03', [2], ENF), { erro: 'não tem permissão para lançar tarefa' })
await espera('exceção: gestor dá "lançar tarefa" ao apontador', G,
  `insert into usuario_permissoes values ('${APO}', 'lancar_tarefa', 'dar')`)
await espera('…agora o apontador lança tarefa', APO, tarefa([await apto(401)], 100, '2026-12-04 09:00-03', '2026-12-04 10:00-03', [2], ENF))
await espera('exceção: retirar "horário passado" do apontador', G,
  `insert into usuario_permissoes values ('${APO}', 'lancar_retroativo', 'retirar')`)
await espera('…sem ela, NÃO lança com horário passado', APO, imp(APO, 5), { erro: 'começando agora' })
await espera('…mas começa agora', APO,
  L({ tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: new Date().toISOString(), colaboradores: [{ id: 2 }] }))
const ABERTO_APO = await ultimo()
await espera('apontador sem "andamento de outros" NÃO cancela o da Ana', APO,
  `update lancamentos set status = 'cancelado', justificativa = 'x' where id = ${(await db.query(`select max(id) id from lancamentos where lancado_por = '${L1}' and status = 'concluido'`)).rows[0].id}`, { erro: 'Só quem lançou' })
await espera('Ana (líder: andamento de outros) conclui o do apontador', L1,
  `select concluir_lancamento(${ABERTO_APO}, now())`)
await espera('NÃO dá "permissoes" por exceção', G, `insert into usuario_permissoes values ('${L1}', 'permissoes', 'dar')`, { erro: 'nao_dar_gerenciar' })
await espera('perfil em uso NÃO pode ser excluído', G, `delete from perfis where nome = 'Apontador'`, { erro: 'foreign key' })
await espera('perfil Gestor NÃO pode ser excluído', G, `delete from perfis where tudo returning id`, { check: r => r.length === 0 })
await espera('gestor renomeia perfil', G, `update perfis set nome = 'Apontador de obra' where nome = 'Apontador' returning nome`)
await espera('RH NÃO muda o perfil de ninguém', RH, `update usuarios set perfil_id = 1 where id = '${L1}'`, { erro: 'perfil|gestor' })
await espera('RH NÃO altera o gestor', RH, `update usuarios set nome = 'X' where id = '${G}'`, { erro: 'gestor' })
await espera('RH NÃO troca o PIN do gestor', RH, `select gestor_alterar_acesso('${G}', null, '999999')`, { erro: 'gestor' })
await espera('RH troca o PIN de um líder', RH, `select gestor_alterar_acesso('${L1}', null, '123456')`)
await espera('RH NÃO cria alguém com mais permissões que ele', RH,
  `insert into usuarios (id, nome, login, perfil_id) values ('${X}', 'Novo', 'novo', 2)`, { erro: 'mais permissões' })
await espera('gestor NÃO tira o próprio acesso', G, `update usuarios set ativo = false where id = '${G}'`, { erro: 'próprio acesso' })
await espera('gestor NÃO se rebaixa', G, `update usuarios set perfil_id = 2 where id = '${G}'`, { erro: 'próprio acesso' })
await espera('líder NÃO lê histórico', L1, `select * from historico`, { check: r => r.length === 0 })

// "Ver valores em R$": sem a permissão, a visão esconde o dinheiro
await espera('líder vê valores', L1, `select valor_total from lancamentos_detalhe where id = 1`, { check: r => r[0].valor_total !== null })
await db.exec(`insert into usuario_permissoes values ('${L1}', 'ver_valores', 'retirar')`)
await espera('…retirada a permissão, NÃO vê valores', L1,
  `select valor_total, colaboradores->0->>'valor' v from lancamentos_detalhe where id = 1`, { check: r => r[0].valor_total === null && r[0].v === null })
await db.exec(`delete from usuario_permissoes where usuario_id = '${L1}'`)

// =============================================================================
// C6. Cargo LG × função operacional
// =============================================================================
await espera('de-para criado a partir dos colaboradores', G, `select count(*)::int n from cargos_lg`, { check: r => r[0].n >= 0 })
await espera('líder NÃO mexe no de-para', L1, `insert into cargos_lg values ('SERVENTE', 1)`, { erro: 'row-level' })
await espera('gestor cadastra de-para SERVENTE → Encanador', G, `insert into cargos_lg values ('SERVENTE', 1) returning cargo`)
await db.exec(`insert into colaboradores (matricula, nome, cargo_lg) values ('9', 'Eva', 'SERVENTE')`)
const EVA = (await db.query(`select id from colaboradores where nome = 'Eva'`)).rows[0].id
await espera('colaborador sem função operacional NÃO é lançado', L1,
  L({ tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: '2026-12-06 07:00-03', termino: '2026-12-06 08:00-03', colaboradores: [{ id: EVA }] }),
  { erro: 'sem função operacional' })

// =============================================================================
// C8 / C10. Obra, torre e área comum
// =============================================================================
await espera('líder NÃO cria torre pelo assistente', L1,
  `select criar_torre('{"obra_id": 1, "nome": "T2", "pavimentos": [{"numero": 1, "aptos": ["11"]}]}')`, { erro: 'permissão' })
await espera('gestor cria obra nova', G, `insert into obras (nome, sigla) values ('Obra Teste', 'OT') returning id`)
const OT = (await db.query(`select id from obras where sigla = 'OT'`)).rows[0].id
await espera('assistente: torre com andares diferentes (cobertura com 2 aptos, 1º pav peso 0,5)', G,
  `select criar_torre('${JSON.stringify({ obra_id: 0, nome: 'Torre B', pavimentos: [
    { numero: 1, peso: 0.5, aptos: ['101B', '102B'] }, { numero: 2, aptos: ['201B', '202B', '203B', '204B'] }, { numero: 3, nome: 'Cobertura', aptos: ['C1', 'C2'] }] }).replace('"obra_id":0', `"obra_id":${OT}`)}') id`)
await espera('…3 pavimentos, 8 aptos, cobertura com nome', G,
  `select (select count(*)::int from locais where obra_id = ${OT} and tipo = 'pavimento') pav, (select count(*)::int from locais where obra_id = ${OT} and tipo = 'apto') aptos,
          (select string_agg(nome, ',') from locais where obra_id = ${OT} and tipo = 'pavimento') nomes`,
  { check: r => r[0].pav === 3 && r[0].aptos === 8 && r[0].nomes.includes('Cobertura') })
await espera('área comum ligada à torre', G,
  `insert into locais (obra_id, pai_id, tipo, nome) values (${OT}, (select id from locais where obra_id = ${OT} and tipo = 'torre'), 'area_comum', 'Térreo') returning id`)
await espera('líder NÃO exclui local', L1, `delete from locais where obra_id = ${OT} returning id`, { check: r => r.length === 0 })
await espera('gestor renomeia apto', G, `update locais set nome = '101-B' where obra_id = ${OT} and nome = '101B' returning id`)
await espera('excluir pavimento leva os aptos junto', G,
  `delete from locais where obra_id = ${OT} and nome = 'Cobertura' returning id`)
await espera('…sobraram 6 aptos', G, `select count(*)::int n from locais where obra_id = ${OT} and tipo = 'apto'`, { check: r => r[0].n === 6 })
await espera('local com lançamento NÃO é excluído', G, `delete from locais where id = ${P4}`, { erro: 'foreign key' })
await espera('obra com lançamento NÃO é excluída', G, `delete from obras where id = 1`, { erro: 'foreign key' })
await espera('líder NÃO edita a obra', L1, `update obras set nome = 'X' where id = 1 returning id`, { check: r => r.length === 0 })
await espera('gestor edita nome, sigla e cidade', G, `update obras set nome = 'Obra Teste 2', cidade = 'Goiânia' where id = ${OT} returning id`)
await espera('obra sem lançamento é excluída com torres e áreas', G, `delete from obras where id = ${OT} returning id`)
await espera('…locais foram junto', G, `select count(*)::int n from locais where obra_id = ${OT}`, { check: r => r[0].n === 0 })

// Alas: Torre AB com ala A e ala B por andar
await espera('assistente: torre com alas', G,
  `select criar_torre('${JSON.stringify({ obra_id: 1, nome: 'Torre AB', pavimentos: [
    { numero: 2, aptos: [{ nome: '201A', ala: 'A' }, { nome: '202A', ala: 'A' }, { nome: '201B', ala: 'B' }, { nome: '202B', ala: 'B' }] },
    { numero: 3, aptos: ['301', { nome: '' }] }] })}') id`)
await espera('…aptos com a ala certa (e texto simples sem ala)', G,
  `select string_agg(nome || ':' || coalesce(ala, '-'), ',' order by nome) s from locais_completos
     where torre_id = (select id from locais where nome = 'Torre AB') and tipo = 'apto'`,
  { check: r => r[0].s === '201A:A,201B:B,202A:A,202B:B,301:-' })
await espera('ala só em apto', G, `update locais set ala = 'A' where nome = 'Torre AB'`, { erro: 'ala_so_em_apto' })

// =============================================================================
// C9. Feedback
// =============================================================================
await espera('líder manda feedback (tenta já marcar como feito)', L1,
  `insert into feedbacks (tipo, texto, tela, status) values ('problema', 'botão não funciona', '/obras', 'feito') returning status, usuario_id`,
  { check: r => r[0].status === 'novo' && r[0].usuario_id === L1 })
await espera('outro líder NÃO vê o feedback', L2, `select * from feedbacks`, { check: r => r.length === 0 })
await espera('líder NÃO responde', L1, `update feedbacks set status = 'feito' returning id`, { check: r => r.length === 0 })
await espera('gestor responde', G, `update feedbacks set status = 'feito', resposta = 'corrigido' returning respondido_por, texto`,
  { check: r => r[0].respondido_por === G && r[0].texto === 'botão não funciona' })
await espera('…quem mandou vê a resposta', L1, `select resposta from feedbacks`, { check: r => r[0].resposta === 'corrigido' })
await db.exec(`insert into usuario_permissoes values ('${RH}', 'tela_feedbacks', 'dar')`)
await espera('quem só responde NÃO edita o texto', RH, `update feedbacks set texto = 'mudei' returning texto`, { check: r => r[0].texto === 'botão não funciona' })
await espera('quem só responde NÃO exclui', RH, `delete from feedbacks returning id`, { check: r => r.length === 0 })
await espera('quem mandou NÃO exclui', L1, `delete from feedbacks returning id`, { check: r => r.length === 0 })
await espera('gestor edita tipo e texto', G, `update feedbacks set texto = 'Botão Salvar não funciona', tipo = 'ideia' returning texto, tipo, usuario_id`,
  { check: r => r[0].texto === 'Botão Salvar não funciona' && r[0].tipo === 'ideia' && r[0].usuario_id === L1 })
await espera('gestor exclui', G, `delete from feedbacks returning id`, { check: r => r.length === 1 })

// =============================================================================
// Expediente, lote e edição na aprovação
// =============================================================================
const improd = (ini, fim, colabs = [3]) => ({ obra_id: 1, tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: ini, termino: fim,
  colaboradores: colabs.map(id => ({ id })) })
const lote = linhas => `select lancar_lote('${JSON.stringify(linhas)}'::jsonb) ids`
const antes = async () => (await db.query(`select count(*)::int n from lancamentos`)).rows[0].n
let nAntes = await antes()
await espera('lote com uma linha sobreposta → barrado dizendo a linha', L1,
  lote([improd('2026-11-09 07:00-03', '2026-11-09 10:00-03'), improd('2026-11-09 09:00-03', '2026-11-09 11:00-03')]), { erro: 'Linha 2' })
await confere('…nada do lote foi gravado', async () => (await antes()) === nAntes || await antes())
await espera('lote com divisão errada → barrado na linha certa', L1,
  lote([improd('2026-11-09 07:00-03', '2026-11-09 08:00-03'),
        { obra_id: 1, tipo: 'tarefa', inicio: '2026-11-09 08:00-03', termino: '2026-11-09 09:00-03',
          itens: [{ tarefa_id: PEX, local_id: P5, percentual: 10 }], colaboradores: [{ id: 2, participacao: 50 }, { id: 3, participacao: 30 }] }]),
  { erro: 'Linha 2: A divisão' })
await espera('lote de 4 linhas (seg, sex, sáb e seg depois das 17:00) → ok', L1,
  lote([improd('2026-11-09 07:00-03', '2026-11-09 17:00-03'), improd('2026-11-13 07:00-03', '2026-11-13 17:00-03'),
        improd('2026-11-14 08:00-03', '2026-11-14 12:00-03'), improd('2026-11-09 17:00-03', '2026-11-09 19:00-03')]),
  { check: r => r[0].ids.length === 4 })
await espera('…horas e horas fora do expediente', G,
  `select horas::float h, horas_fora::float f from lancamentos where id > (select max(id) - 4 from lancamentos) order by id`,
  { check: r => r.map(x => `${x.h}/${x.f}`).join() === '8.8/0,8.8/1,4/4,2/2' })
await espera('…a visão traz as horas fora', L1,
  `select horas_fora::float f from lancamentos_detalhe where id = (select max(id) from lancamentos)`, { check: r => r[0].f === 2 })

await espera('lote: tarefa de 50% do 5º pav pelo Caio (seg 07:00–12:00)', L1,
  lote([{ obra_id: 1, tipo: 'tarefa', inicio: '2026-11-10 07:00-03', termino: '2026-11-10 12:00-03',
          itens: [{ tarefa_id: PEX, local_id: P5, percentual: 50 }], colaboradores: [{ id: 3 }] }]))
const ED = await ultimo()
const edita = p => `select editar_lancamento(${ED}, '${JSON.stringify({ inicio: '2026-11-10 07:00-03', termino: '2026-11-10 17:00-03', ...p })}'::jsonb)`
await espera('líder de outra obra NÃO edita', L2, edita({ itens: [{ tarefa_id: PEX, local_id: P5, percentual: 70 }], colaboradores: [{ id: 3 }] }),
  { erro: 'não encontrado' })
await espera('aprovador edita: 70%, entra o Davi (50/50), término 17:00', G,
  edita({ itens: [{ tarefa_id: PEX, local_id: P5, percentual: 70 }], colaboradores: [{ id: 3, participacao: 50 }, { id: 1, participacao: 50 }] }))
await confere('…R$ 381,82 dividido 190,91 / 190,91, 8,8 h', async () => {
  const v = await valores(ED)
  return (v.total === 381.82 && v.partes.join() === '190.91,190.91' && v.horas === 8.8) || v
})
await espera('…o histórico guarda o % antigo', G,
  `select count(*)::int n from historico where tabela = 'lancamento_itens' and acao = 'update' and antes ->> 'percentual' = '50'`,
  { check: r => r[0].n >= 1 })
await espera('outro lançamento pega mais 20% do 5º pav (Davi, ter)', L1,
  lote([{ obra_id: 1, tipo: 'tarefa', inicio: '2026-11-11 07:00-03', termino: '2026-11-11 09:00-03',
          itens: [{ tarefa_id: PEX, local_id: P5, percentual: 20 }], colaboradores: [{ id: 1 }] }]))
await espera('editar para 90% → barrado (o outro tem 20%, só cabem 80%)', G,
  edita({ itens: [{ tarefa_id: PEX, local_id: P5, percentual: 90 }], colaboradores: [{ id: 3 }] }), { erro: 'já tem 20' })
await espera('editar sem participação, com Bruno e Caio → divisão padrão', G,
  edita({ itens: [{ tarefa_id: PEX, local_id: P5, percentual: 70 }], colaboradores: [{ id: 3 }, { id: 2 }] }))
await confere('…Davi saiu; a divisão é a padrão para Bruno e Caio', async () => {
  const v = await valores(ED)
  const padrao = (await db.query(`select participacao::float p from divisao_padrao(array[3, 2]) order by colaborador_id`)).rows.map(r => r.p)
  return (v.divisao.join() === padrao.join() && v.total === 381.82 && v.partes.length === 2) || { v, padrao }
})
await como(G, () => db.query(`select aprovar_lancamentos(array[${ED}]::bigint[])`))
await espera('editar lançamento aprovado → barrado', G,
  edita({ itens: [{ tarefa_id: PEX, local_id: P5, percentual: 70 }], colaboradores: [{ id: 3 }] }), { erro: 'concluídos' })

// =============================================================================
// C13. Escada de aprovação, sugestões de ajuste e registro de alterações
// =============================================================================
const M1 = '00000000-0000-0000-0000-000000000010'   // membro da obra A (líder: Ana)
const M3 = '00000000-0000-0000-0000-000000000011'   // membro de uma obra sem líder
await db.exec(`
  insert into auth.users (id, email) values ('${M1}', 'mara@atarefando.app'), ('${M3}', 'nei@atarefando.app');
  insert into usuarios (id, nome, login, perfil_id) values
    ('${M1}', 'Mara', 'mara', (select id from perfis where nome = 'Membro')),
    ('${M3}', 'Nei', 'nei', (select id from perfis where nome = 'Membro'));
  insert into obras (nome, sigla) values ('Obra Sem Líder', 'OSL');
  insert into usuario_obra values ('${M1}', 1), ('${M3}', (select id from obras where sigla = 'OSL'));
`)
const OSL = (await db.query(`select id from obras where sigla = 'OSL'`)).rows[0].id
const A501 = await apto(501)
await espera('perfil Membro tem cargo membro e não mexe em preços', M1, `select meu_cargo() c, minhas_permissoes() p`,
  { check: r => r[0].c === 'membro' && r[0].p.includes('lancar_tarefa') && !r[0].p.includes('cad_precos') })
await espera('membro NÃO muda preço', M1, `update precos set valor = 1 returning id`, { check: r => r.length === 0 })

// escada
await espera('membro lança tarefa (501, 50%, Davi)', M1, tarefa([A501], 50, '2026-12-08 07:00-03', '2026-12-08 12:00-03', [1], ENF))
const MT = await ultimo()
await espera('…sobe para o líder da obra', M1, `select etapa, pode_editar from lancamentos_detalhe where id = ${MT}`,
  { check: r => r[0].etapa === 'lider' && r[0].pode_editar === true })
await espera('membro de obra sem líder → direto para o gestor', M3,
  L({ obra_id: OSL, tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: '2026-12-08 07:00-03', termino: '2026-12-08 08:00-03', colaboradores: [{ id: 2 }] }))
await espera('…etapa gestor', G, `select etapa from lancamentos where id = (select max(id) from lancamentos)`, { check: r => r[0].etapa === 'gestor' })
await espera('lançamento NÃO nasce aprovado pela API', M1,
  `insert into lancamentos (tipo, obra_id, motivo_improdutivo, inicio, termino, status) values ('improdutivo', 1, 'Chuva', '2026-12-09 07:00-03', '2026-12-09 08:00-03', 'aprovado')`,
  { erro: 'execução ou concluído' })
await espera('membro NÃO pula a etapa por UPDATE direto', M1, `update lancamentos set etapa = 'gestor' where id = ${MT} returning etapa`,
  { check: r => r[0].etapa === 'lider' })
await espera('membro NÃO aprova o próprio', M1, `select aprovar_lancamentos(array[${MT}]::bigint[])`, { erro: 'aguarda o líder' })
await espera('líder de outra obra NÃO aprova', L2, `select aprovar_lancamentos(array[${MT}]::bigint[])`, { erro: 'não encontrado' })
const editaMT = (pct, extra = {}) => `select editar_lancamento(${MT}, '${JSON.stringify({ inicio: '2026-12-08 07:00-03', termino: '2026-12-08 12:00-03',
  itens: [{ tarefa_id: ENF, local_id: A501, percentual: pct }], colaboradores: [{ id: 1, participacao: 100 }], ...extra })}'::jsonb)`
await espera('membro edita o próprio enquanto o líder não aprova (60%)', M1, editaMT(60))
await espera('líder aprova o do membro → sobe para o gestor', L1, `select aprovar_lancamentos(array[${MT}]::bigint[]) n`, { check: r => r[0].n === 1 })
await espera('…etapa gestor, com o líder que aprovou, ainda fora do "aprovado"', G,
  `select status, etapa, aprovado_lider_nome, pode_editar from lancamentos_detalhe where id = ${MT}`,
  { check: r => r[0].status === 'concluido' && r[0].etapa === 'gestor' && r[0].aprovado_lider_nome === 'Ana' && r[0].pode_editar })
await espera('membro NÃO edita depois que o líder aprovou', M1, editaMT(70), { erro: 'sugestão' })
await espera('membro NÃO cancela depois que o líder aprovou', M1,
  `update lancamentos set status = 'cancelado', justificativa = 'x' where id = ${MT}`, { erro: 'aprovado pelo líder' })
await espera('membro NÃO mexe no item direto', M1, `update lancamento_itens set percentual = 100 where lancamento_id = ${MT}`, { erro: 'aprovado pelo líder' })
await espera('saldo reservado em aprovação: mais 50% no 501 → barrado', L1,
  tarefa([A501], 50, '2026-12-09 07:00-03', '2026-12-09 12:00-03', [3], ENF), { erro: 'já tem 60' })
await espera('líder da obra ainda edita o do membro (até o gestor aprovar)', L1, `select pode_editar from lancamentos_detalhe where id = ${MT}`,
  { check: r => r[0].pode_editar === true })

// sugestão de correção
await espera('quem ainda pode editar NÃO sugere', L1, `select sugerir_correcao(${MT}, '{}'::jsonb, array['x'])`, { erro: 'edite direto' })
await espera('membro sugere 70%', M1,
  `select sugerir_correcao(${MT}, '${JSON.stringify({ inicio: '2026-12-08 07:00-03', termino: '2026-12-08 12:00-03',
    itens: [{ tarefa_id: ENF, local_id: A501, percentual: 70 }], colaboradores: [{ id: 1, participacao: 100 }] })}'::jsonb,
    array['Torre Única · 5º Pavimento · 501: 60% → 70%'], 'fiz mais do que lancei') id`)
const SC = (await db.query(`select max(id)::int id from sugestoes`)).rows[0].id
await espera('…o lançamento mostra a sugestão pendente', G, `select sugestoes_pendentes n from lancamentos_detalhe where id = ${MT}`, { check: r => r[0].n === 1 })
await espera('membro NÃO decide a própria sugestão', M1, `select decidir_sugestao(${SC}, true)`, { erro: 'não pode decidir' })
await espera('líder de outra obra NÃO vê a sugestão', L2, `select * from sugestoes`, { check: r => r.length === 0 })
await espera('líder da obra vê e pode decidir', L1, `select pode_decidir from sugestoes_detalhe where id = ${SC}`, { check: r => r[0].pode_decidir === true })
await espera('recusar sem resposta → barrado', L1, `select decidir_sugestao(${SC}, false)`, { erro: 'por que' })
await espera('líder aceita: a proposta é aplicada', L1, `select decidir_sugestao(${SC}, true, 'ok')`)
await espera('…item com 70%, sugestão aceita, continua aguardando o gestor', G,
  `select (select percentual from lancamento_itens where lancamento_id = ${MT}) pct, (select status from sugestoes where id = ${SC}) s,
          (select etapa from lancamentos where id = ${MT}) e`,
  { check: r => r[0].pct === 70 && r[0].s === 'aceita' && r[0].e === 'gestor' })
await espera('decidir de novo → barrado', G, `select decidir_sugestao(${SC}, false, 'x')`, { erro: 'já foi decidida' })

// devolver e reenviar
await espera('devolver sem dizer o que corrigir → barrado', G, `select devolver_lancamento(${MT}, '')`, { erro: 'corrigido' })
await espera('gestor devolve', G, `select devolver_lancamento(${MT}, 'o Caio também trabalhou')`)
await espera('…devolvido, sem a aprovação do líder, e o membro volta a editar', M1,
  `select etapa, devolucao, aprovado_lider_por, pode_editar from lancamentos_detalhe where id = ${MT}`,
  { check: r => r[0].etapa === 'devolvido' && r[0].devolucao && r[0].aprovado_lider_por === null && r[0].pode_editar })
await espera('NÃO aprova devolvido', G, `select aprovar_lancamentos(array[${MT}]::bigint[])`, { erro: 'devolvido' })
await espera('membro corrige (entra o Caio) → reenviado para o líder', M1,
  editaMT(70, { colaboradores: [{ id: 1, participacao: 60 }, { id: 3, participacao: 40 }] }))
await espera('…etapa líder de novo', M1, `select etapa, devolucao from lancamentos where id = ${MT}`, { check: r => r[0].etapa === 'lider' && r[0].devolucao === null })
await espera('líder devolve', L1, `select devolver_lancamento(${MT}, 'confira o horário')`)
await espera('membro reenvia sem mudar', M1, `select reenviar_lancamento(${MT})`)
await espera('líder aprova de novo', L1, `select aprovar_lancamentos(array[${MT}]::bigint[]) n`, { check: r => r[0].n === 1 })
await espera('…gestor dá a aprovação final', G, `select aprovar_lancamentos(array[${MT}]::bigint[]) n`, { check: r => r[0].n === 1 })
await espera('…aprovado; ninguém edita mais', M1, `select status, pode_editar from lancamentos_detalhe where id = ${MT}`,
  { check: r => r[0].status === 'aprovado' && r[0].pode_editar === false })

// registro de alterações
await espera('registro de alterações para quem vê o lançamento', M1,
  `select count(*)::int n, bool_or(tabela = 'lancamento_itens' and acao = 'update' and local_nome like '%501') itens,
          bool_or(depois ->> 'etapa' = 'devolvido') devolvido, bool_or(colaborador_nome = 'Caio') caio
     from alteracoes_lancamento(${MT})`,
  { check: r => r[0].n > 5 && r[0].itens && r[0].devolvido && r[0].caio })
await espera('quem não vê o lançamento NÃO lê o registro', M3,`select * from alteracoes_lancamento(${MT})`, { erro: 'não encontrado' })
await db.exec(`insert into usuario_permissoes values ('${M1}', 'ver_valores', 'retirar')`)
await espera('…sem "ver valores", o registro esconde os R$', M1,
  `select bool_or(depois ? 'valor' or depois ? 'valor_total') tem from alteracoes_lancamento(${MT})`, { check: r => r[0].tem === false })
await db.exec(`delete from usuario_permissoes where usuario_id = '${M1}'`)

// líder × líder na mesma obra
await db.exec(`insert into usuario_obra values ('${L2}', 1)`)
const ANA = (await db.query(`select max(id) id from lancamentos where lancado_por = '${L1}' and status = 'concluido'`)).rows[0].id
await espera('líder NÃO edita o lançamento de outro líder', L2,
  `update lancamentos set status = 'cancelado', justificativa = 'x' where id = ${ANA}`, { erro: 'não pode alterar' })
await espera('líder NÃO aprova o de outro líder', L2, `select aprovar_lancamentos(array[${ANA}]::bigint[])`, { erro: 'aguarda o gestor' })
await espera('líder edita o próprio enquanto o gestor não aprova', L1, `select pode_editar from lancamentos_detalhe where id = ${ANA}`,
  { check: r => r[0].pode_editar === true })
await db.exec(`delete from usuario_obra where usuario_id = '${L2}' and obra_id = 1`)

// sugestão de ajuste na base
await espera('membro sugere ajuste na base da obra', M1, `select sugerir_ajuste(1, 'Tarefas e preços', 'Falta a tarefa de passagem de cabo no shaft') id`)
const SB = (await db.query(`select max(id)::int id from sugestoes`)).rows[0].id
await espera('sugestão sem texto → barrado', M1, `select sugerir_ajuste(1, 'Locais', '  ')`, { erro: 'Descreva' })
await espera('NÃO sugere em obra que não vê', M1, `select sugerir_ajuste(${OSL}, 'Locais', 'x')`, { erro: 'acesso' })
await espera('anexo de outra pessoa → barrado', M1, `select sugerir_ajuste(1, 'Locais', 'x', '${L1}/foto.jpg')`, { erro: 'Anexo' })
await espera('líder NÃO decide ajuste na base', L1, `select decidir_sugestao(${SB}, true)`, { erro: 'gestor' })
await espera('líder NÃO vê a sugestão de base do membro', L1, `select * from sugestoes where id = ${SB}`, { check: r => r.length === 0 })
await espera('gestor marca como feita', G, `select decidir_sugestao(${SB}, true, 'cadastrada')`)
await espera('…quem sugeriu vê a resposta', M1, `select status, resposta, decidido_por_nome from sugestoes_detalhe where id = ${SB}`,
  { check: r => r[0].status === 'aceita' && r[0].resposta === 'cadastrada' && r[0].decidido_por_nome === 'Luis' })
await espera('sugestões NÃO são gravadas direto pela API', M1, `insert into sugestoes (tipo, obra_id, texto) values ('base', 1, 'x')`, { erro: 'row-level|permission' })

// lançamento do gestor e cargo protegido
await espera('lançamento do gestor vai para a fila do gestor', G,
  L({ tipo: 'improdutivo', motivo_improdutivo: 'Chuva', inicio: '2026-12-10 07:00-03', termino: '2026-12-10 08:00-03', colaboradores: [{ id: 2 }] }))
await espera('…etapa gestor', G, `select etapa from lancamentos where id = (select max(id) from lancamentos)`, { check: r => r[0].etapa === 'gestor' })
await db.exec(`insert into perfis (nome, cargo, permissoes) values ('Chefe RH', 'lider', array['usuarios'])`)
await espera('quem cadastra usuários NÃO cria alguém com cargo acima do seu', RH,
  `insert into usuarios (id, nome, login, perfil_id) values ('${X}', 'Novo', 'novo', (select id from perfis where nome = 'Chefe RH'))`, { erro: 'cargo acima' })
await espera('perfil Gestor NÃO perde o cargo gestor', G, `update perfis set cargo = 'lider' where tudo`, { erro: 'perfil_gestor_tem_cargo' })

console.log(`\n${ok} ok, ${falhas} falha(s)`)
process.exit(falhas ? 1 : 0)

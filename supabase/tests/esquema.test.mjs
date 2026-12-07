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
  insert into usuarios (id, nome, login, perfil) values
    ('${G}', 'Luis', 'luis', 'gestor'), ('${L1}', 'Ana', 'ana', 'lider'), ('${L2}', 'Beto', 'beto', 'lider');
  insert into obras (nome, sigla) values ('Wish Gran Six', 'WGS'), ('Now Laguna', 'NLA');
  insert into usuario_obra values ('${L1}', 1), ('${L2}', 2);
  insert into funcoes (nome, categoria, grupo_divisao) values ('Encanador', 'oficial', 'oficial'), ('Ajudante', 'ajudante', 'ajudante');
  insert into colaboradores (matricula, nome, funcao_id) values ('1', 'Davi', 1), ('2', 'Bruno', 2), ('3', 'Caio', 1);
  insert into salarios (colaborador_id, valor, vigente_desde) values (1, 5500, '2026-01-01'), (2, 3500, '2026-01-01'), (3, 5500, '2026-01-01');
`)

// --- Gestor: assistente de locais e tabela de preços
await espera('gestor gera torre (3º ao 5º pav, 6 aptos, 3º com peso 0,5)', G,
  `select gerar_torre(1, 'Torre Única', 3, 5, 6, '', '{"3": 0.5}')`)
await espera('líder NÃO gera torre', L1, `select gerar_torre(1, 'Torre X', 1, 2, 4)`, { erro: 'gestor|row-level' })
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

const lanc = (local, pct, ini, fim, colabs, status = 'concluido') => [
  `insert into lancamentos (tipo, obra_id, tarefa_id, local_id, percentual, inicio, termino, status)
   values ('tarefa', 1, 1, ${local}, ${pct}, '${ini}', ${fim ? `'${fim}'` : 'null'}, '${status}')`,
  ...colabs.map(([c, p]) => `insert into lancamento_colaboradores (lancamento_id, colaborador_id, participacao)
   values (currval('lancamentos_id_seq'), ${c}, ${p})`),
  `select l.valor_total::float total, array_agg(lc.valor::float order by lc.colaborador_id) partes
     from lancamentos l join lancamento_colaboradores lc on lc.lancamento_id = l.id
    where l.id = currval('lancamentos_id_seq') group by l.valor_total`,
]

// --- Lançamentos
await esperaTx('líder lança 60% do 4º pav, Davi 60 / Bruno 40 → R$ 327,27', L1,
  lanc(P4, 60, '2026-11-20 07:00-03', '2026-11-20 17:00-03', [[1, 60], [2, 40]]),
  { check: r => r[0].total === 327.27 && r[0].partes[0] === 196.36 && r[0].partes[1] === 130.91 })
await esperaTx('mesmo item com mais 50% → barrado (só cabem 40%)', L1,
  lanc(P4, 50, '2026-11-21 07:00-03', '2026-11-21 17:00-03', [[3, 100]]), { erro: 'já tem 60' })
await esperaTx('mesmo item com mais 40% → ok, fecha 100%', L1,
  lanc(P4, 40, '2026-11-21 07:00-03', '2026-11-21 17:00-03', [[3, 100]]))
await esperaTx('3º pav (peso 0,5) 100% → R$ 272,73', L1,
  lanc(P3, 100, '2026-11-24 07:00-03', '2026-11-24 12:00-03', [[3, 100]]),
  { check: r => r[0].total === 272.73 })
await esperaTx('Davi em horário sobreposto → barrado', L1,
  lanc(P5, 50, '2026-11-20 15:00-03', '2026-11-20 18:00-03', [[1, 100]]), { erro: 'sem_sobreposicao|conflicting' })
await esperaTx('Davi abre tarefa (em execução)', L1,
  lanc(P5, 50, '2026-11-25 07:00-03', null, [[1, 100]], 'em_execucao'))
await esperaTx('Davi abre outra tarefa com a primeira aberta → barrado', L1,
  lanc(P5, 10, '2026-11-26 07:00-03', null, [[1, 100]], 'em_execucao'), { erro: 'sem_sobreposicao|conflicting' })
await esperaTx('divisão somando 90% → barrado', L1,
  lanc(P5, 10, '2026-11-27 07:00-03', '2026-11-27 09:00-03', [[2, 50], [3, 40]]), { erro: 'somar 100' })
await esperaTx('término antes do início → barrado', L1,
  lanc(P5, 10, '2026-11-27 17:00-03', '2026-11-27 07:00-03', [[2, 100]]), { erro: 'termino_depois' })
await esperaTx('início no futuro → barrado', L1,
  lanc(P5, 10, '2030-01-01 07:00-03', null, [[2, 100]], 'em_execucao'), { erro: 'futuro' })

await espera('líder NÃO aprova', L1, `update lancamentos set status = 'aprovado' where id = 1`, { erro: 'Só o gestor' })
await espera('líder NÃO apaga', L1, `delete from lancamentos where id = 1 returning id`, { check: r => r.length === 0 })
await espera('gestor aprova', G, `update lancamentos set status = 'aprovado' where id = 1 returning aprovado_por`, { check: r => r[0].aprovado_por === G })
await espera('líder NÃO altera aprovado', L1, `update lancamentos set percentual = 10 where id = 1`, { erro: 'aprovado' })
await espera('cancelar sem motivo → barrado', L1, `update lancamentos set status = 'cancelado' where id = 3`, { erro: 'cancelado_tem_motivo' })
await espera('cancelar com motivo libera o item', L1,
  `update lancamentos set status = 'cancelado', justificativa = 'lançado errado' where local_id = ${P3} and status = 'concluido' returning id`)
await esperaTx('após cancelar, 3º pav pode ser lançado de novo', L1,
  lanc(P3, 100, '2026-11-24 13:00-03', '2026-11-24 17:00-03', [[3, 100]]))

await espera('líder tenta valor manual em adicional → zerado', L1,
  `insert into lancamentos (tipo, obra_id, descricao, inicio, termino, status, valor_total)
   values ('adicional', 1, 'ajuste de prumada', '2026-11-28 07:00-03', '2026-11-28 09:00-03', 'concluido', 5000) returning valor_total`,
  { check: r => r[0].valor_total === null })
await espera('líder NÃO lança prêmio', L1,
  `insert into lancamentos (tipo, obra_id, descricao, inicio) values ('premio', 1, 'mutirão', '2026-11-28 07:00-03')`, { erro: 'Prêmio' })
await espera('retrabalho sem causa → barrado', L1,
  `insert into lancamentos (tipo, obra_id, tarefa_id, local_id, inicio) values ('retrabalho', 1, 1, ${P4}, '2026-11-28 10:00-03')`,
  { erro: 'retrabalho_tem_causa' })

// --- Visibilidade entre líderes
await espera('líder da obra B NÃO lança na obra A', L2,
  `insert into lancamentos (tipo, obra_id, descricao, inicio) values ('adicional', 1, 'x', '2026-11-28 07:00-03')`, { erro: 'row-level|acesso' })
await espera('líder da obra B NÃO vê lançamentos da obra A', L2, `select id from lancamentos`, { check: r => r.length === 0 })
await espera('líder da obra B NÃO vê salários', L2, `select * from salarios`, { check: r => r.length === 0 })
await espera('líder da obra A vê salários de quem trabalhou com ele', L1, `select colaborador_id from salarios order by 1`, { check: r => r.length === 3 })
await espera('líder vê todos os colaboradores ativos para escolher', L2, `select id from colaboradores`, { check: r => r.length === 3 })

// D12: Caio trabalha na obra B → Beto passa a ver as tarefas do Caio na obra A
await db.exec(`insert into tarefas_obra (obra_id, descricao, disciplina, nivel) values (2, 'Verba teste', 'HDS', 'verba');
               insert into precos (tarefa_id, valor, vigente_desde) values (2, 100, '2026-01-01');
               insert into locais (obra_id, tipo, nome) values (2, 'area_comum', 'Térreo');`)
const AC = (await db.query(`select id from locais where obra_id = 2`)).rows[0].id
await esperaTx('Beto lança Caio na obra B', L2, [
  `insert into lancamentos (tipo, obra_id, tarefa_id, local_id, percentual, inicio, termino, status)
   values ('tarefa', 2, 2, ${AC}, 100, '2026-11-30 07:00-03', '2026-11-30 10:00-03', 'concluido')`,
  `insert into lancamento_colaboradores (lancamento_id, colaborador_id, participacao) values (currval('lancamentos_id_seq'), 3, 100)`])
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
await espera('líder NÃO substitui função', L1, `select substituir_funcao(2::smallint, 1::smallint)`, { erro: 'gestor' })
await espera('gestor substitui Ajudante por Encanador em tudo', G, `select substituir_funcao(2::smallint, 1::smallint)`)
await espera('…Bruno agora é Encanador e Ajudante sumiu', G,
  `select (select funcao_id from colaboradores where id = 2) f, (select count(*)::int from funcoes where id = 2) n`, { check: r => r[0].f === 1 && r[0].n === 0 })

// Acesso dos usuários
await espera('líder NÃO altera acesso de outro', L1, `select gestor_alterar_acesso('${L2}', 'x123', '999999')`, { erro: 'gestor' })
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

console.log(`\n${ok} ok, ${falhas} falha(s)`)
process.exit(falhas ? 1 : 0)

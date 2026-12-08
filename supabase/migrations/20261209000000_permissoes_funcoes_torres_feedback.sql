-- =============================================================================
-- Atarefando — lista de correções (08/12/2026)
--   C2  perfis e permissões (por perfil e exceções por pessoa), conferidas no banco
--   C6  cargo do LG × função operacional (de-para que só sugere)
--   C8  editar/excluir obra, torre e área comum (as chaves estrangeiras protegem o que tem lançamento)
--   C9  feedback / bug (o anexo fica no Storage, em outra migração)
--   C10 criar torre pelo assistente (layout montado na tela, gravado de uma vez)
-- =============================================================================

-- =============================================================================
-- C2. Catálogo de permissões
-- =============================================================================
create table permissoes (
  chave  text primary key,
  grupo  text not null,
  rotulo text not null,
  ajuda  text,
  ordem  int  not null
);

insert into permissoes (ordem, grupo, chave, rotulo, ajuda) values
  (10, 'Telas',         'tela_lancar',        'Ver a tela Lançar', null),
  (11, 'Telas',         'tela_relatorio',     'Ver o Relatório', 'Mostra os lançamentos das obras que a pessoa vê.'),
  (12, 'Telas',         'tela_obras',         'Ver a tela Obras', 'Consultar locais, tarefas e preços. Alterar depende dos cadastros.'),
  (13, 'Telas',         'tela_feedbacks',     'Ver e responder os feedbacks', 'Qualquer pessoa pode enviar feedback.'),
  (20, 'Obras',         'todas_obras',        'Ver e lançar em todas as obras', 'Sem esta, só nas obras ligadas à pessoa (tela Usuários).'),
  (30, 'Lançar',        'lancar_tarefa',      'Lançar tarefa', null),
  (31, 'Lançar',        'lancar_retrabalho',  'Lançar retrabalho', null),
  (32, 'Lançar',        'lancar_adicional',   'Lançar adicional', null),
  (33, 'Lançar',        'lancar_improdutivo', 'Lançar improdutivo', null),
  (34, 'Lançar',        'lancar_premio',      'Lançar prêmio', null),
  (35, 'Lançar',        'lancar_retroativo',  'Informar horário passado', 'Sem esta, só "Começar agora".'),
  (40, 'Andamento',     'andamento_outros',   'Concluir e cancelar lançamentos de outras pessoas', 'Sem esta, só os que a própria pessoa lançou.'),
  (50, 'Aprovação',     'aprovar',            'Aprovar e recusar (tela Aprovação)', 'Inclui alterar lançamentos já aprovados.'),
  (51, 'Aprovação',     'fechar_competencia', 'Fechar a competência', 'Fase 2.'),
  (60, 'Valores',       'ver_valores',        'Ver valores em R$', 'Esconde os valores nas telas e no relatório.'),
  (61, 'Valores',       'ver_salarios',       'Ver salários', 'Dos colaboradores que trabalharam nas obras da pessoa.'),
  (70, 'Cadastros',     'cad_obras',          'Obras: criar, editar, encerrar e excluir', null),
  (71, 'Cadastros',     'cad_locais',         'Torres, pavimentos, aptos e áreas comuns', null),
  (72, 'Cadastros',     'cad_precos',         'Tarefas e preços', null),
  (73, 'Cadastros',     'cad_valor_funcao',   'Valor por função', null),
  (74, 'Cadastros',     'cad_colaboradores',  'Colaboradores, salários e importação do LG', null),
  (75, 'Cadastros',     'cad_funcoes',        'Funções operacionais e de-para do LG', null),
  (80, 'Relatórios',    'exportar',           'Exportar para Excel', null),
  (90, 'Configurações', 'usuarios',           'Usuários, PINs e obras de cada um', 'Não altera gestores nem muda perfis.'),
  (91, 'Configurações', 'permissoes',         'Perfis e permissões', 'Exclusiva do perfil Gestor.');

-- =============================================================================
-- C2. Perfis
-- =============================================================================
create table perfis (
  id         smallserial primary key,
  nome       text not null unique check (length(trim(nome)) > 0),
  tudo       boolean not null default false,       -- perfil Gestor: tem tudo, sempre
  permissoes text[] not null default '{}',
  constraint so_gestor_gerencia_permissoes check (tudo or not ('permissoes' = any (permissoes)))
);
create unique index um_perfil_gestor on perfis (tudo) where tudo;

insert into perfis (nome, tudo, permissoes) values
  ('Gestor', true, '{}'),
  ('Líder', false, array['tela_lancar', 'tela_obras', 'lancar_tarefa', 'lancar_retrabalho', 'lancar_adicional',
                         'lancar_improdutivo', 'lancar_retroativo', 'andamento_outros', 'ver_valores', 'ver_salarios']);

-- só chaves do catálogo, sem repetição, na ordem do catálogo
create function limpar_permissoes_perfil() returns trigger
language plpgsql set search_path = public as $$
begin
  new.permissoes := array(select p.chave from permissoes p where p.chave = any (new.permissoes) order by p.ordem);
  new.nome := trim(new.nome);
  return new;
end $$;
create trigger limpar before insert or update on perfis for each row execute function limpar_permissoes_perfil();

alter table usuarios add column perfil_id smallint references perfis;
update usuarios set perfil_id = (select id from perfis where nome = case when perfil = 'gestor' then 'Gestor' else 'Líder' end);
alter table usuarios alter column perfil_id set not null;
alter table usuarios drop column perfil;
drop type perfil_usuario;

-- exceções por pessoa
create table usuario_permissoes (
  usuario_id uuid not null references usuarios on delete cascade,
  permissao  text not null references permissoes on delete cascade,
  efeito     text not null check (efeito in ('dar', 'retirar')),
  primary key (usuario_id, permissao),
  constraint nao_dar_gerenciar check (not (permissao = 'permissoes' and efeito = 'dar'))
);

create trigger hist after insert or update or delete on perfis             for each row execute function registrar_historico();
create trigger hist after insert or update or delete on usuario_permissoes for each row execute function registrar_historico();

-- -----------------------------------------------------------------------------
-- Permissões efetivas: as do perfil (Gestor = todas) + "dar" − "retirar".
-- O Gestor nunca perde "permissoes" e "usuarios"; só o Gestor tem "permissoes".
-- -----------------------------------------------------------------------------
create function permissoes_de(p_usuario uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  v_tudo  boolean;
  v_perms text[];
begin
  select p.tudo, case when p.tudo then (select array_agg(chave) from permissoes) else p.permissoes end
    into v_tudo, v_perms
  from usuarios u join perfis p on p.id = u.perfil_id
  where u.id = p_usuario and u.ativo;
  if not found then
    return '{}';
  end if;
  return array(
    select c from (
      select unnest(v_perms) as c
      union
      select permissao from usuario_permissoes where usuario_id = p_usuario and efeito = 'dar'
      except
      select permissao from usuario_permissoes
       where usuario_id = p_usuario and efeito = 'retirar'
         and not (v_tudo and permissao in ('permissoes', 'usuarios'))
    ) x
    where c <> 'permissoes' or v_tudo
    order by c);
end $$;

create function minhas_permissoes() returns text[]
language sql stable security definer set search_path = public as $$
  select permissoes_de(auth.uid())
$$;

create function tem(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select p = any (permissoes_de(auth.uid()))
$$;

-- compatibilidade: "gestor" = quem gerencia permissões
create or replace function eh_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select tem('permissoes')
$$;

create or replace function pode_ver_obra(o int) returns boolean
language sql stable security definer set search_path = public as $$
  select tem('todas_obras') or o in (select minhas_obras())
$$;

-- -----------------------------------------------------------------------------
-- Proteção dos usuários: ninguém sobe o próprio poder
-- -----------------------------------------------------------------------------
create function proteger_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_era_gestor boolean := false;
  v_vira_gestor boolean := false;
begin
  -- sem login (migrações, SQL do painel): sem restrição
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    select tudo into v_era_gestor from perfis where id = old.perfil_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select tudo into v_vira_gestor from perfis where id = new.perfil_id;
  end if;

  if not tem('permissoes') then
    if v_era_gestor or v_vira_gestor then
      raise exception 'Só um gestor cria ou altera outro gestor.';
    end if;
    if tg_op = 'UPDATE' and new.perfil_id <> old.perfil_id then
      raise exception 'Só quem gerencia permissões muda o perfil de alguém.';
    end if;
    if tg_op = 'INSERT' and exists (
         select unnest(permissoes) from perfis where id = new.perfil_id
         except select unnest(minhas_permissoes())) then
      raise exception 'Você não pode criar alguém com mais permissões do que você.';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.id = auth.uid() and v_era_gestor and (not new.ativo or not v_vira_gestor) then
    raise exception 'Você não pode tirar o seu próprio acesso de gestor.';
  end if;
  if tg_op = 'DELETE' and old.id = auth.uid() then
    raise exception 'Você não pode excluir o seu próprio usuário.';
  end if;
  return coalesce(new, old);
end $$;

create trigger proteger before insert or update or delete on usuarios
  for each row execute function proteger_usuario();

-- Gestor altera usuário (login) e PIN
create or replace function gestor_alterar_acesso(p_usuario uuid, p_login text default null, p_pin text default null)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_login text := lower(trim(p_login));
  v_email text;
begin
  if not tem('usuarios') then
    raise exception 'Sem permissão para alterar o acesso de outros usuários.';
  end if;
  if not exists (select 1 from usuarios where id = p_usuario) then
    raise exception 'Usuário não encontrado.';
  end if;
  if not tem('permissoes') and exists (
       select 1 from usuarios u join perfis p on p.id = u.perfil_id where u.id = p_usuario and p.tudo) then
    raise exception 'Só um gestor altera o acesso de outro gestor.';
  end if;

  if v_login is not null and v_login <> '' then
    if v_login !~ '^[a-z0-9._-]{3,}$' then
      raise exception 'Usuário: só letras minúsculas, números, ponto ou traço (mínimo 3).';
    end if;
    if exists (select 1 from usuarios where login = v_login and id <> p_usuario) then
      raise exception 'Já existe um usuário "%".', v_login;
    end if;
    v_email := v_login || '@atarefando.app';
    update usuarios set login = v_login where id = p_usuario;
    update auth.users set email = v_email, updated_at = now() where id = p_usuario;
    update auth.identities
       set identity_data = identity_data || jsonb_build_object('email', v_email), updated_at = now()
     where user_id = p_usuario and provider = 'email';
  end if;

  if p_pin is not null and p_pin <> '' then
    if length(p_pin) < 6 then
      raise exception 'O PIN precisa ter pelo menos 6 caracteres.';
    end if;
    update auth.users
       set encrypted_password = crypt(p_pin, gen_salt('bf')), updated_at = now()
     where id = p_usuario;
  end if;
end $$;

-- =============================================================================
-- C6. Cargo do LG × função operacional
--   funcoes = funções operacionais (aparecem no lançamento, definem 60/40 e valor-hora)
--   colaboradores.cargo_lg = cargo da matrícula (vem do LG)
--   cargos_lg = de-para que SUGERE a função operacional na importação
-- =============================================================================
create table cargos_lg (
  cargo     text primary key,
  funcao_id smallint references funcoes on delete set null
);
insert into cargos_lg (cargo, funcao_id)
select distinct on (upper(trim(cargo_lg))) upper(trim(cargo_lg)), funcao_id
from colaboradores where cargo_lg is not null and trim(cargo_lg) <> ''
order by upper(trim(cargo_lg)), funcao_id;

create or replace function substituir_funcao(p_de smallint, p_para smallint) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not tem('cad_funcoes') then
    raise exception 'Sem permissão para alterar funções.';
  end if;
  if p_de = p_para then
    raise exception 'Escolha uma função diferente.';
  end if;
  if not exists (select 1 from funcoes where id = p_para) then
    raise exception 'Função de destino não existe.';
  end if;

  update colaboradores set funcao_id = p_para where funcao_id = p_de;
  update cargos_lg     set funcao_id = p_para where funcao_id = p_de;
  delete from obra_funcao_valor a
   using obra_funcao_valor b
   where a.funcao_id = p_de and b.funcao_id = p_para
     and a.obra_id = b.obra_id and a.vigente_desde = b.vigente_desde;
  update obra_funcao_valor set funcao_id = p_para where funcao_id = p_de;
  delete from funcoes where id = p_de;
end $$;

-- =============================================================================
-- C10. Criar torre pelo assistente
--   p = { obra_id, nome, pavimentos: [{ numero, nome?, peso, aptos: ["1501", "1502", …] }] }
-- =============================================================================
create function criar_torre(p jsonb) returns int
language plpgsql security invoker set search_path = public as $$
declare
  v_obra  int := (p ->> 'obra_id')::int;
  v_torre int;
  v_pav   int;
  r       jsonb;
begin
  if not tem('cad_locais') then
    raise exception 'Sem permissão para cadastrar locais.';
  end if;
  if length(trim(coalesce(p ->> 'nome', ''))) = 0 then
    raise exception 'Dê um nome para a torre.';
  end if;
  if jsonb_array_length(coalesce(p -> 'pavimentos', '[]'::jsonb)) = 0 then
    raise exception 'A torre precisa de pelo menos um pavimento.';
  end if;

  insert into locais (obra_id, pai_id, tipo, nome, ordem)
  values (v_obra, null, 'torre', trim(p ->> 'nome'),
          coalesce((select max(ordem) + 1 from locais where obra_id = v_obra and pai_id is null), 1))
  returning id into v_torre;

  for r in select * from jsonb_array_elements(p -> 'pavimentos') loop
    insert into locais (obra_id, pai_id, tipo, nome, ordem, peso)
    values (v_obra, v_torre, 'pavimento',
            coalesce(nullif(trim(r ->> 'nome'), ''), (r ->> 'numero') || 'º Pavimento'),
            (r ->> 'numero')::int, coalesce((r ->> 'peso')::numeric, 1))
    returning id into v_pav;

    insert into locais (obra_id, pai_id, tipo, nome, ordem)
    select v_obra, v_pav, 'apto', trim(a), o
    from jsonb_array_elements_text(coalesce(r -> 'aptos', '[]'::jsonb)) with ordinality as x(a, o)
    where trim(a) <> '';
  end loop;

  return v_torre;
end $$;

create or replace function gerar_torre(
  p_obra int, p_torre text, p_pav_inicial int, p_pav_final int, p_aptos_por_pav int,
  p_sufixo text default '', p_pesos jsonb default '{}'::jsonb
) returns int
language plpgsql security invoker set search_path = public as $$
begin
  if p_pav_final < p_pav_inicial or p_aptos_por_pav < 1 then
    raise exception 'Pavimentos ou aptos por pavimento inválidos.';
  end if;
  return criar_torre(jsonb_build_object(
    'obra_id', p_obra, 'nome', p_torre,
    'pavimentos', (select jsonb_agg(jsonb_build_object(
                     'numero', v, 'peso', coalesce((p_pesos ->> v::text)::numeric, 1),
                     'aptos', (select jsonb_agg((v * 100 + i)::text || coalesce(p_sufixo, '') order by i)
                              from generate_series(1, p_aptos_por_pav) i)) order by v)
                   from generate_series(p_pav_inicial, p_pav_final) v)));
end $$;

-- =============================================================================
-- C9. Feedback / bug
-- =============================================================================
create table feedbacks (
  id             bigserial primary key,
  usuario_id     uuid not null default auth.uid() references usuarios on delete cascade,
  tipo           text not null check (tipo in ('problema', 'ideia')),
  texto          text not null check (length(trim(texto)) > 0),
  tela           text,
  versao         text,
  dispositivo    text,
  anexo          text,              -- caminho no bucket "feedback": <usuario>/<arquivo>
  status         text not null default 'novo' check (status in ('novo', 'em_analise', 'feito', 'nao_vai_ser_feito')),
  resposta       text,
  respondido_por uuid references usuarios,
  respondido_em  timestamptz,
  criado_em      timestamptz not null default now()
);
create index on feedbacks (status, criado_em desc);

create function preparar_feedback() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.usuario_id := auth.uid();
    new.status := 'novo';
    new.resposta := null; new.respondido_por := null; new.respondido_em := null;
    new.criado_em := now();
  else
    -- quem responde só muda situação e resposta
    new.usuario_id := old.usuario_id; new.tipo := old.tipo; new.texto := old.texto; new.tela := old.tela;
    new.versao := old.versao; new.dispositivo := old.dispositivo; new.anexo := old.anexo; new.criado_em := old.criado_em;
    if new.status is distinct from old.status or new.resposta is distinct from old.resposta then
      new.respondido_por := auth.uid();
      new.respondido_em := now();
    end if;
  end if;
  return new;
end $$;
create trigger preparar before insert or update on feedbacks for each row execute function preparar_feedback();

-- =============================================================================
-- Gatilhos dos lançamentos com permissões no lugar de "é gestor"
-- =============================================================================
create or replace function validar_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_aprovar boolean := tem('aprovar');
  v_comp    competencias;
  v_rotulo  text;
begin
  if tg_op = 'UPDATE' then
    if old.status = 'fechado' then
      raise exception 'Lançamento % já está fechado na competência e não pode ser alterado.', old.id;
    end if;
    if old.status in ('cancelado', 'recusado') and new.status <> old.status then
      raise exception 'Lançamento % está %: faça um lançamento novo em vez de reabrir.', old.id, old.status;
    end if;
    if new.tipo <> old.tipo or new.obra_id <> old.obra_id then
      raise exception 'Tipo e obra do lançamento não mudam: cancele e lance de novo.';
    end if;
  end if;

  -- Competência fechada não recebe nada novo
  new.competencia := competencia_de(new.inicio);
  select * into v_comp from competencias where referencia = new.competencia;
  if found and v_comp.status = 'fechada' and new.status <> 'fechado' then
    raise exception 'A competência %/% está fechada.', extract(month from new.competencia), extract(year from new.competencia);
  end if;

  if not pode_ver_obra(new.obra_id) then
    raise exception 'Você não tem acesso a esta obra.';
  end if;

  -- Aprovar e recusar: só o que foi concluído, e só quem aprova
  if new.status in ('aprovado', 'recusado') and (tg_op = 'INSERT' or old.status <> new.status) then
    if tg_op = 'INSERT' or old.status <> 'concluido' then
      raise exception 'Só lançamentos concluídos podem ser aprovados ou recusados.';
    end if;
    if not v_aprovar then
      raise exception 'Só quem tem a permissão de aprovar aprova ou recusa lançamentos.';
    end if;
  end if;
  if new.status = 'fechado' and (tg_op = 'INSERT' or old.status <> 'fechado') and not tem('fechar_competencia') then
    raise exception 'Sem permissão para fechar a competência.';
  end if;

  if tg_op = 'INSERT' then
    if not tem('lancar_' || new.tipo) then
      select lower(rotulo) into v_rotulo from permissoes where chave = 'lancar_' || new.tipo;
      raise exception 'Seu perfil não tem permissão para %.', coalesce(v_rotulo, new.tipo::text);
    end if;
    if not tem('lancar_retroativo') and (new.inicio < now() - interval '30 minutes' or new.termino is not null) then
      raise exception 'Seu perfil só permite lançar começando agora (sem informar horário passado).';
    end if;
    new.lancado_por := auth.uid();
    new.lancado_em  := now();
  else
    new.lancado_por := old.lancado_por;
    new.lancado_em  := old.lancado_em;
    if old.status = 'aprovado' and not v_aprovar then
      raise exception 'Lançamento aprovado só pode ser alterado por quem aprova.';
    end if;
    if old.lancado_por is distinct from auth.uid() and not v_aprovar and not tem('andamento_outros') then
      raise exception 'Só quem lançou pode concluir ou cancelar este lançamento.';
    end if;
  end if;

  -- Nada no futuro (tolerância de 15 min para relógios desacertados)
  if new.inicio > now() + interval '15 minutes' or new.termino > now() + interval '15 minutes' then
    raise exception 'Início e término não podem estar no futuro.';
  end if;

  -- Carimbos
  if new.status = 'concluido' and (tg_op = 'INSERT' or old.status = 'em_execucao') then
    new.concluido_em := now();
  end if;
  if new.status = 'aprovado' and (tg_op = 'INSERT' or old.status <> 'aprovado') then
    new.aprovado_por := auth.uid();
    new.aprovado_em := now();
  end if;

  -- Horas e valor: sempre calculados aqui
  new.horas := horas_uteis(new.inicio, new.termino);
  if new.tipo = 'tarefa' then
    new.valor_total := (select sum(valor) from lancamento_itens where lancamento_id = new.id);
  elsif new.tipo = 'improdutivo' then
    new.valor_total := 0;
  elsif new.tipo in ('adicional', 'retrabalho') then
    new.valor_total := (select sum(valor_do_colaborador(new, c.colaborador_id, c.participacao))
                        from lancamento_colaboradores c where c.lancamento_id = new.id);
  elsif new.valor_total is null or new.valor_total <= 0 then
    raise exception 'Informe o valor do prêmio.';
  end if;

  return new;
end $$;

-- quem pode mexer nos itens e na equipe de um lançamento
create function pode_alterar_lancamento(l lancamentos) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not pode_ver_obra(l.obra_id) then
    raise exception 'Você não tem acesso a esta obra.';
  end if;
  if l.status = 'fechado' then
    raise exception 'Lançamento % já está fechado na competência.', l.id;
  end if;
  if tem('aprovar') then
    return;
  end if;
  if l.status = 'aprovado' then
    raise exception 'Lançamento aprovado só pode ser alterado por quem aprova.';
  end if;
  if l.lancado_por is distinct from auth.uid() and not tem('andamento_outros') then
    raise exception 'Só quem lançou pode alterar este lançamento.';
  end if;
end $$;

create or replace function preparar_colaborador() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l      lancamentos;
  v_nome text;
begin
  select * into l from lancamentos where id = new.lancamento_id;
  perform pode_alterar_lancamento(l);
  if tg_op = 'INSERT' then
    if not exists (select 1 from colaboradores where id = new.colaborador_id and ativo) then
      raise exception 'Colaborador inativo não pode ser lançado.';
    end if;
    select nome into v_nome from colaboradores where id = new.colaborador_id and funcao_id is null;
    if found then
      raise exception '% está sem função operacional: defina na tela Colaboradores.', v_nome;
    end if;
  end if;

  new.periodo := tstzrange(l.inicio, l.termino, '[)');
  new.ativo   := l.status not in ('cancelado', 'recusado');
  if l.tipo in ('tarefa', 'premio') then
    if new.participacao is null then
      raise exception 'Informe a participação de cada colaborador.';
    end if;
  else
    new.participacao := null;
  end if;
  new.valor := valor_do_colaborador(l, new.colaborador_id, new.participacao);
  return new;
end $$;

create or replace function validar_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l        lancamentos;
  v_tarefa tarefas_obra;
  v_local  locais_completos;
  v_ja     int;
  v_preco  numeric;
  v_dia    date;
begin
  select * into l from lancamentos where id = new.lancamento_id;
  perform pode_alterar_lancamento(l);
  if not tem('aprovar') then
    -- quantidade é sempre 1 para quem não aprova
    new.quantidade := case when tg_op = 'INSERT' then 1 else old.quantidade end;
  end if;
  if l.tipo not in ('tarefa', 'retrabalho') then
    raise exception 'Só tarefa e retrabalho têm serviço e local.';
  end if;

  select * into v_tarefa from tarefas_obra     where id = new.tarefa_id;
  select * into v_local  from locais_completos where id = new.local_id;

  if tg_op = 'UPDATE' then
    if new.lancamento_id <> old.lancamento_id or new.tarefa_id <> old.tarefa_id or new.local_id <> old.local_id then
      raise exception 'O item não muda de serviço nem de local: remova e lance outro.';
    end if;
  else
    if v_tarefa.obra_id <> l.obra_id or v_local.obra_id <> l.obra_id then
      raise exception 'Tarefa e local precisam ser da mesma obra do lançamento.';
    end if;
    if not v_tarefa.ativa then
      raise exception 'A tarefa "%" está inativa.', v_tarefa.descricao;
    end if;
    if not v_local.ativo then
      raise exception 'O local % está desativado.', v_local.caminho;
    end if;
    if (v_tarefa.nivel = 'apto'      and v_local.tipo <> 'apto')
    or (v_tarefa.nivel = 'pavimento' and v_local.tipo <> 'pavimento')
    or (v_tarefa.nivel = 'torre'     and v_local.tipo <> 'torre') then
      raise exception 'A tarefa "%" é lançada por %, mas o local % é %.', v_tarefa.descricao, v_tarefa.nivel, v_local.caminho, v_local.tipo;
    end if;
    if v_tarefa.torre_id is not null and v_local.torre_id is distinct from v_tarefa.torre_id then
      raise exception 'A tarefa "%" tem preço só para outra torre.', v_tarefa.descricao;
    end if;
  end if;

  new.tipo  := l.tipo;
  new.ativo := l.status not in ('cancelado', 'recusado');

  if l.tipo = 'tarefa' then
    if new.percentual is null then
      raise exception 'Informe o %% executado em %.', v_local.caminho;
    end if;
    if new.ativo then
      perform pg_advisory_xact_lock(new.tarefa_id, new.local_id);
      select coalesce(sum(percentual), 0) into v_ja
      from lancamento_itens
      where tipo = 'tarefa' and ativo
        and tarefa_id = new.tarefa_id and local_id = new.local_id
        and id <> new.id;
      if v_ja + new.percentual > 100 then
        raise exception '% já tem % lançado. Só cabem mais %. Para pagar de novo, lance como retrabalho.',
          v_local.caminho, v_ja || '%', (100 - v_ja) || '%';
      end if;
    end if;
    v_dia := (l.inicio at time zone 'America/Sao_Paulo')::date;
    v_preco := preco_vigente(new.tarefa_id, v_dia);
    if v_preco is null then
      raise exception 'A tarefa "%" não tem preço vigente em %.', v_tarefa.descricao, to_char(v_dia, 'DD/MM/YYYY');
    end if;
    new.valor_unitario := v_preco;
    new.valor := round(v_preco * new.quantidade * v_local.peso * new.percentual / 100.0, 2);
  else
    new.percentual := null;
    new.valor_unitario := null;
    new.valor := null;
  end if;
  return new;
end $$;

-- "Ver valores em R$": a visão esconde os valores de quem não tem a permissão
drop view lancamentos_detalhe;
create view lancamentos_detalhe with (security_invoker = true) as
select l.id, l.tipo, l.obra_id, l.inicio, l.termino, l.status, l.descricao, l.causa, l.motivo_improdutivo,
       l.justificativa, l.lancamento_original_id, l.competencia, l.lancado_por, l.lancado_em, l.concluido_em,
       l.aprovado_por, l.aprovado_em, l.horas,
       case when tem('ver_valores') then l.valor_total end as valor_total,
       o.nome  as obra_nome,
       o.sigla as obra_sigla,
       u.nome  as lancado_por_nome,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'id', i.id, 'tarefa_id', i.tarefa_id, 'tarefa', t.descricao, 'codigo', t.codigo,
                  'disciplina', t.disciplina, 'nivel', t.nivel,
                  'local_id', i.local_id, 'local', lc.caminho, 'percentual', i.percentual,
                  'valor', case when tem('ver_valores') then i.valor end)
                  order by lc.torre_id, lc.pai_id, lc.ordem, lc.nome)
         from lancamento_itens i
         left join tarefas_obra t      on t.id = i.tarefa_id
         left join locais_completos lc on lc.id = i.local_id
         where i.lancamento_id = l.id), '[]'::jsonb) as itens,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'id', c.colaborador_id, 'nome', co.nome, 'matricula', co.matricula, 'funcao', f.nome,
                  'participacao', c.participacao,
                  'valor', case when tem('ver_valores') then c.valor end)
                  order by co.nome)
         from lancamento_colaboradores c
         left join colaboradores co on co.id = c.colaborador_id
         left join funcoes f        on f.id = co.funcao_id
         where c.lancamento_id = l.id), '[]'::jsonb) as colaboradores
from lancamentos l
left join obras o    on o.id = l.obra_id
left join usuarios u on u.id = l.lancado_por;

-- =============================================================================
-- RLS: "gestor" vira a permissão de cada cadastro
-- =============================================================================
drop policy gestor on usuarios;
drop policy gestor on obras;
drop policy gestor on usuario_obra;
drop policy gestor on funcoes;
drop policy gestor on servicos;
drop policy gestor on competencias;
drop policy gestor on obra_funcao_valor;
drop policy gestor on locais;
drop policy gestor on tarefas_obra;
drop policy gestor on precos;
drop policy gestor on colaboradores;
drop policy gestor on salarios;
drop policy gestor on alertas_colaborador;
drop policy ler on usuario_obra;
drop policy ler on colaboradores;
drop policy ler on salarios;
drop policy ler on lancamentos;
drop policy ler on lancamento_colaboradores;
drop policy ler on lancamento_itens;
drop policy ler on alertas_colaborador;
drop policy ler on historico;
drop policy remover on lancamento_colaboradores;
drop policy remover on lancamento_itens;

create policy escrever on usuarios          for all to authenticated using ((select tem('usuarios')))          with check ((select tem('usuarios')));
create policy escrever on obras             for all to authenticated using ((select tem('cad_obras')))         with check ((select tem('cad_obras')));
create policy ler      on usuario_obra      for select to authenticated using (usuario_id = auth.uid() or (select tem('usuarios')));
create policy escrever on usuario_obra      for all to authenticated using ((select tem('usuarios')))          with check ((select tem('usuarios')));
create policy escrever on funcoes           for all to authenticated using ((select tem('cad_funcoes')))       with check ((select tem('cad_funcoes')));
create policy escrever on servicos          for all to authenticated using ((select tem('cad_precos')))        with check ((select tem('cad_precos')));
create policy escrever on competencias      for all to authenticated using ((select tem('fechar_competencia'))) with check ((select tem('fechar_competencia')));
create policy escrever on obra_funcao_valor for all to authenticated using ((select tem('cad_valor_funcao')))  with check ((select tem('cad_valor_funcao')));
create policy escrever on locais            for all to authenticated using ((select tem('cad_locais')))        with check ((select tem('cad_locais')));
create policy escrever on tarefas_obra      for all to authenticated using ((select tem('cad_precos')))        with check ((select tem('cad_precos')));
create policy escrever on precos            for all to authenticated using ((select tem('cad_precos')))        with check ((select tem('cad_precos')));
create policy ler      on colaboradores     for select to authenticated using ((ativo and (select eh_usuario())) or (select tem('cad_colaboradores')));
create policy escrever on colaboradores     for all to authenticated using ((select tem('cad_colaboradores'))) with check ((select tem('cad_colaboradores')));
create policy ler      on salarios          for select to authenticated
  using ((select tem('cad_colaboradores')) or ((select tem('ver_salarios')) and colaborador_id in (select colaboradores_visiveis())));
create policy escrever on salarios          for all to authenticated using ((select tem('cad_colaboradores'))) with check ((select tem('cad_colaboradores')));

create policy ler on lancamentos for select to authenticated using (pode_ver_lancamento(id, obra_id));
create policy ler on lancamento_colaboradores for select to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_lancamento(l.id, l.obra_id)));
create policy ler on lancamento_itens for select to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_lancamento(l.id, l.obra_id)));
create policy remover on lancamento_colaboradores for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_ver_obra(l.obra_id)
                 and (l.lancado_por = auth.uid() or tem('andamento_outros') or tem('aprovar'))));
create policy remover on lancamento_itens for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_ver_obra(l.obra_id)
                 and (l.lancado_por = auth.uid() or tem('andamento_outros') or tem('aprovar'))));

create policy ler      on alertas_colaborador for select to authenticated
  using ((select tem('aprovar')) or colaborador_id in (select colaboradores_visiveis()));
create policy escrever on alertas_colaborador for all to authenticated using ((select tem('aprovar'))) with check ((select tem('aprovar')));
create policy ler      on historico for select to authenticated using ((select tem('permissoes')));

-- tabelas novas
alter table permissoes         enable row level security;
alter table perfis             enable row level security;
alter table usuario_permissoes enable row level security;
alter table cargos_lg          enable row level security;
alter table feedbacks          enable row level security;

create policy ler      on permissoes for select to authenticated using ((select eh_usuario()));
create policy ler      on perfis     for select to authenticated using ((select eh_usuario()));
create policy criar    on perfis     for insert to authenticated with check ((select tem('permissoes')) and not tudo);
create policy editar   on perfis     for update to authenticated using ((select tem('permissoes'))) with check ((select tem('permissoes')));
create policy excluir  on perfis     for delete to authenticated using ((select tem('permissoes')) and not tudo);
create policy ler      on usuario_permissoes for select to authenticated
  using (usuario_id = auth.uid() or (select tem('usuarios')) or (select tem('permissoes')));
create policy escrever on usuario_permissoes for all to authenticated using ((select tem('permissoes'))) with check ((select tem('permissoes')));
create policy ler      on cargos_lg  for select to authenticated using ((select eh_usuario()));
create policy escrever on cargos_lg  for all to authenticated using ((select tem('cad_funcoes'))) with check ((select tem('cad_funcoes')));
create policy ler      on feedbacks  for select to authenticated using (usuario_id = auth.uid() or (select tem('tela_feedbacks')));
create policy enviar   on feedbacks  for insert to authenticated with check ((select eh_usuario()));
create policy responder on feedbacks for update to authenticated using ((select tem('tela_feedbacks'))) with check ((select tem('tela_feedbacks')));

-- =============================================================================
-- Permissões da API
-- =============================================================================
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- o catálogo não se edita pela API; "tudo" (perfil Gestor) não se liga nem desliga pela API
revoke insert, update, delete on permissoes from authenticated;
revoke insert, update on perfis from authenticated;
grant insert (nome, permissoes), update (nome, permissoes) on perfis to authenticated;

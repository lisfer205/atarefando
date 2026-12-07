-- =============================================================================
-- Atarefando — esquema inicial (Fase 0)
-- Gestão de tarefas da mão de obra da Surya Instal (CC 951)
--
-- A segurança fica no banco (RLS): o código do site é público (GitHub Pages).
-- Travas principais:
--   * um item (obra + tarefa + local) não passa de 100% executado;
--   * um colaborador não tem duas tarefas abertas nem horários sobrepostos;
--   * nada é apagado: toda alteração vai para o histórico.
-- =============================================================================

create extension if not exists btree_gist;

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type perfil_usuario    as enum ('gestor', 'lider');
create type tipo_local        as enum ('torre', 'pavimento', 'apto', 'area_comum');
-- em que tipo de local a tarefa é lançada
create type nivel_tarefa      as enum ('apto', 'pavimento', 'torre', 'verba');
create type tipo_lancamento   as enum ('tarefa', 'retrabalho', 'adicional', 'premio', 'improdutivo');
create type status_lancamento as enum ('em_execucao', 'concluido', 'aprovado', 'recusado', 'cancelado', 'fechado');
create type categoria_funcao  as enum ('oficial', 'meio_oficial', 'ajudante', 'nao_producao');

-- -----------------------------------------------------------------------------
-- Usuários (quem entra no app) — colaborador NÃO é usuário
-- -----------------------------------------------------------------------------
create table usuarios (
  id        uuid primary key references auth.users on delete cascade,
  nome      text not null,
  login     text not null unique,
  perfil    perfil_usuario not null default 'lider',
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Obras
-- -----------------------------------------------------------------------------
create table obras (
  id           serial primary key,
  nome         text not null unique,
  sigla        text unique,
  cidade       text,
  spe          text,
  cnpj         text,
  centro_custo text,
  ativa        boolean not null default true,
  criada_em    timestamptz not null default now()
);

create table usuario_obra (
  usuario_id uuid not null references usuarios on delete cascade,
  obra_id    int  not null references obras on delete cascade,
  primary key (usuario_id, obra_id)
);

-- -----------------------------------------------------------------------------
-- Funções e valor por função (D6, D6b, D6c)
--   valor-hora = salário de referência ÷ 22 ÷ 8,8   (sem PIV)
--   diária     = salário de referência ÷ 22
-- -----------------------------------------------------------------------------
create table funcoes (
  id            smallserial primary key,
  nome          text not null unique,
  disciplina    text,                       -- ELE, HDS… (null = ambas)
  categoria     categoria_funcao not null,
  -- na divisão 60/40 (D4): em qual grupo a função entra
  grupo_divisao text not null default 'oficial' check (grupo_divisao in ('oficial', 'ajudante'))
);

create table obra_funcao_valor (
  id                 serial primary key,
  obra_id            int not null references obras on delete cascade,
  funcao_id          smallint not null references funcoes,
  salario_referencia numeric(12,2) not null check (salario_referencia > 0),
  vigente_desde      date not null default current_date,
  unique (obra_id, funcao_id, vigente_desde)
);

-- -----------------------------------------------------------------------------
-- Locais da obra: torre → pavimento → apto; áreas comuns
--   peso: fração do pavimento que conta como "tipo" (D18: 3º pav. do Now 111 = 0,5)
-- -----------------------------------------------------------------------------
create table locais (
  id      serial primary key,
  obra_id int not null references obras on delete cascade,
  pai_id  int references locais on delete cascade,
  tipo    tipo_local not null,
  nome    text not null,
  ordem   int not null default 0,
  peso    numeric(5,3) not null default 1 check (peso > 0 and peso <= 1),
  ativo   boolean not null default true,
  unique nulls not distinct (obra_id, pai_id, nome)
);
create index on locais (obra_id, tipo);
create index on locais (pai_id);

-- -----------------------------------------------------------------------------
-- Catálogo padrão de serviços (semente: aba DADOS do Now 111 / códigos 01.01…)
-- -----------------------------------------------------------------------------
create table servicos (
  id         serial primary key,
  codigo     text not null unique,
  descricao  text not null,
  disciplina text not null,
  ativo      boolean not null default true
);

-- -----------------------------------------------------------------------------
-- Tarefas da obra (vêm do orçamento / tabela ajustada) e preços com vigência
-- -----------------------------------------------------------------------------
create table tarefas_obra (
  id               serial primary key,
  obra_id          int not null references obras on delete cascade,
  servico_id       int references servicos,          -- ligação ao catálogo padrão (pode vir depois)
  codigo           text,                             -- código na planilha da obra
  descricao        text not null,
  disciplina       text not null,
  apropriacao      text,                             -- código da apropriação no Sienge
  nivel            nivel_tarefa not null,
  torre_id         int references locais,            -- preço específico de uma torre (null = todas)
  horas_planejadas numeric(10,2),
  ativa            boolean not null default true,
  origem           text,                             -- arquivo/aba de onde veio
  criada_em        timestamptz not null default now(),
  unique nulls not distinct (obra_id, descricao, nivel, torre_id)
);
create index on tarefas_obra (obra_id);

create table precos (
  id            serial primary key,
  tarefa_id     int not null references tarefas_obra on delete cascade,
  -- valor por unidade do nível (por apto, por pavimento, por torre ou a verba inteira), sem PIV e sem imposto
  valor         numeric(12,2) not null check (valor >= 0),
  vigente_desde date not null default current_date,
  criado_por    uuid default auth.uid(),
  criado_em     timestamptz not null default now(),
  unique (tarefa_id, vigente_desde)
);

-- -----------------------------------------------------------------------------
-- Colaboradores (importados do LG) e salários com vigência
-- -----------------------------------------------------------------------------
create table colaboradores (
  id        serial primary key,
  matricula text unique,
  nome      text not null,
  funcao_id smallint references funcoes,
  ativo     boolean not null default true,
  admissao  date,
  criado_em timestamptz not null default now()
);

create table salarios (
  id             serial primary key,
  colaborador_id int not null references colaboradores on delete cascade,
  valor          numeric(12,2) not null check (valor > 0),
  vigente_desde  date not null,
  unique (colaborador_id, vigente_desde)
);

-- -----------------------------------------------------------------------------
-- Competências (16 a 15). referencia = 1º dia do mês de pagamento
-- -----------------------------------------------------------------------------
create table competencias (
  referencia  date primary key check (extract(day from referencia) = 1),
  inicio      date not null,
  fim         date not null,
  status      text not null default 'aberta' check (status in ('aberta', 'em_revisao', 'fechada')),
  fechada_por uuid references usuarios,
  fechada_em  timestamptz
);

-- dia 16/11 a 15/12 → competência 01/12
create function competencia_de(t timestamptz) returns date
language sql stable as $$
  select case
    when extract(day from (t at time zone 'America/Sao_Paulo')) >= 16
      then (date_trunc('month', (t at time zone 'America/Sao_Paulo')) + interval '1 month')::date
    else date_trunc('month', (t at time zone 'America/Sao_Paulo'))::date
  end
$$;

-- -----------------------------------------------------------------------------
-- Lançamentos
-- -----------------------------------------------------------------------------
create table lancamentos (
  id                     bigserial primary key,
  tipo                   tipo_lancamento not null,
  obra_id                int not null references obras,
  tarefa_id              int references tarefas_obra,
  local_id               int references locais,
  percentual             smallint check (percentual between 1 and 100),   -- D3
  unidades               text[],                                          -- aptos escolhidos (tarefa por pavimento)
  quantidade             numeric(10,3) not null default 1 check (quantidade > 0),
  valor_unitario         numeric(12,2),
  valor_total            numeric(12,2),
  inicio                 timestamptz not null,
  termino                timestamptz,
  status                 status_lancamento not null default 'em_execucao',
  descricao              text,      -- adicional / prêmio: o que foi feito
  causa                  text,      -- retrabalho: causa (D7)
  motivo_improdutivo     text,
  justificativa          text,      -- cancelamento, recusa
  lancamento_original_id bigint references lancamentos,
  competencia            date,
  lancado_por            uuid not null default auth.uid() references usuarios,
  lancado_em             timestamptz not null default now(),
  concluido_em           timestamptz,
  aprovado_por           uuid references usuarios,
  aprovado_em            timestamptz,

  constraint termino_depois_do_inicio check (termino is null or termino > inicio),
  constraint concluido_tem_termino    check (status in ('em_execucao', 'cancelado') or termino is not null),
  constraint item_obrigatorio         check (tipo not in ('tarefa', 'retrabalho') or (tarefa_id is not null and local_id is not null)),
  constraint tarefa_tem_percentual    check (tipo <> 'tarefa' or percentual is not null),
  constraint retrabalho_tem_causa     check (tipo <> 'retrabalho' or length(trim(coalesce(causa, ''))) > 0),
  constraint adicional_tem_descricao  check (tipo not in ('adicional', 'premio') or length(trim(coalesce(descricao, ''))) > 0),
  constraint improdutivo_tem_motivo   check (tipo <> 'improdutivo' or length(trim(coalesce(motivo_improdutivo, ''))) > 0),
  constraint cancelado_tem_motivo     check (status not in ('cancelado', 'recusado') or length(trim(coalesce(justificativa, ''))) > 0)
);
create index on lancamentos (obra_id, status);
create index on lancamentos (tarefa_id, local_id) where tipo = 'tarefa';
create index on lancamentos (competencia);

-- Quem executou e quanto cabe a cada um (D4: 60% oficiais / 40% ajudantes, editável)
create table lancamento_colaboradores (
  lancamento_id  bigint not null references lancamentos on delete cascade,
  colaborador_id int not null references colaboradores,
  participacao   numeric(5,2) not null check (participacao > 0 and participacao <= 100),
  valor          numeric(12,2),
  -- cópias mantidas por gatilho, usadas nas travas abaixo
  periodo        tstzrange not null,
  ativo          boolean not null default true,
  primary key (lancamento_id, colaborador_id),
  -- D8: nada de duas tarefas abertas nem horários sobrepostos para o mesmo colaborador
  constraint sem_sobreposicao exclude using gist (colaborador_id with =, periodo with &&) where (ativo)
);
create index on lancamento_colaboradores (colaborador_id);

-- Alerta do colaborador cujas tarefas não cobriram o salário (D5)
create table alertas_colaborador (
  id             bigserial primary key,
  colaborador_id int not null references colaboradores,
  competencia    date not null,
  tipo           text not null default 'tarefas_abaixo_do_salario',
  prejuizo       numeric(12,2),
  aberto_em      timestamptz not null default now(),
  justificativa  text,
  fechado_por    uuid references usuarios,
  fechado_em     timestamptz,
  constraint fechado_justificado check (fechado_em is null or length(trim(coalesce(justificativa, ''))) > 0)
);

-- Histórico de tudo (nada é apagado)
create table historico (
  id          bigserial primary key,
  tabela      text not null,
  registro_id text not null,
  acao        text not null,
  antes       jsonb,
  depois      jsonb,
  usuario     uuid default auth.uid(),
  em          timestamptz not null default now()
);
create index on historico (tabela, registro_id);

-- =============================================================================
-- Funções auxiliares de permissão (security definer: leem sem passar pelo RLS)
-- =============================================================================
-- usuário liberado pelo gestor (conta criada no Auth, mas sem linha em usuarios, não vê nada)
create function eh_usuario() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from usuarios where id = auth.uid() and ativo)
$$;

create function eh_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from usuarios where id = auth.uid() and perfil = 'gestor' and ativo)
$$;

create function minhas_obras() returns setof int
language sql stable security definer set search_path = public as $$
  select uo.obra_id
  from usuario_obra uo
  join usuarios u on u.id = uo.usuario_id
  where u.id = auth.uid() and u.ativo
$$;

create function pode_ver_obra(o int) returns boolean
language sql stable security definer set search_path = public as $$
  select eh_gestor() or o in (select minhas_obras())
$$;

-- D12/D12b: o líder vê os colaboradores que já trabalharam nas obras dele (histórico inteiro)
create function colaboradores_visiveis() returns setof int
language sql stable security definer set search_path = public as $$
  select distinct lc.colaborador_id
  from lancamento_colaboradores lc
  join lancamentos l on l.id = lc.lancamento_id
  where l.obra_id in (select minhas_obras())
$$;

create function pode_ver_lancamento(l_id bigint, l_obra int) returns boolean
language sql stable security definer set search_path = public as $$
  select pode_ver_obra(l_obra)
      or exists (select 1 from lancamento_colaboradores lc
                 where lc.lancamento_id = l_id
                   and lc.colaborador_id in (select colaboradores_visiveis()))
$$;

-- =============================================================================
-- Gatilhos
-- =============================================================================

-- Histórico genérico
create function registrar_historico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into historico (tabela, registro_id, acao, antes, depois)
  values (
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id'),
             concat_ws(':', to_jsonb(coalesce(new, old)) ->> 'lancamento_id', to_jsonb(coalesce(new, old)) ->> 'colaborador_id')),
    lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

create trigger hist after insert or update or delete on lancamentos              for each row execute function registrar_historico();
create trigger hist after insert or update or delete on lancamento_colaboradores for each row execute function registrar_historico();
create trigger hist after insert or update or delete on precos                   for each row execute function registrar_historico();
create trigger hist after insert or update or delete on tarefas_obra             for each row execute function registrar_historico();
create trigger hist after insert or update or delete on salarios                 for each row execute function registrar_historico();
create trigger hist after insert or update or delete on obra_funcao_valor        for each row execute function registrar_historico();
create trigger hist after insert or update or delete on usuarios                 for each row execute function registrar_historico();
create trigger hist after insert or update or delete on usuario_obra             for each row execute function registrar_historico();
create trigger hist after insert or update or delete on alertas_colaborador      for each row execute function registrar_historico();

-- Preço vigente de uma tarefa numa data
create function preco_vigente(t int, d date) returns numeric
language sql stable set search_path = public as $$
  select valor from precos
  where tarefa_id = t and vigente_desde <= d
  order by vigente_desde desc
  limit 1
$$;

-- Regras do lançamento: consistência, travamento do item, valor e permissões de status
create function validar_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_tarefa   tarefas_obra;
  v_local    locais;
  v_ja       int;
  v_preco    numeric;
  v_gestor   boolean := eh_gestor();
  v_comp     competencias;
begin
  -- Lançamento já fechado não muda
  if tg_op = 'UPDATE' and old.status = 'fechado' then
    raise exception 'Lançamento % já está fechado na competência e não pode ser alterado.', old.id;
  end if;

  -- Competência fechada não recebe nada novo
  new.competencia := competencia_de(new.inicio);
  select * into v_comp from competencias where referencia = new.competencia;
  if found and v_comp.status = 'fechada' and new.status <> 'fechado' then
    raise exception 'A competência %/% está fechada.', extract(month from new.competencia), extract(year from new.competencia);
  end if;

  -- Quem pode o quê
  if not v_gestor then
    if not pode_ver_obra(new.obra_id) then
      raise exception 'Você não tem acesso a esta obra.';
    end if;
    if new.tipo = 'premio' then
      raise exception 'Prêmio só pode ser lançado pelo gestor.';
    end if;
    if tg_op = 'UPDATE' and old.status = 'aprovado' then
      raise exception 'Lançamento aprovado só pode ser alterado pelo gestor.';
    end if;
    if new.status in ('aprovado', 'fechado') or (new.status = 'recusado' and (tg_op = 'INSERT' or old.status <> 'recusado')) then
      raise exception 'Só o gestor aprova, recusa ou fecha lançamentos.';
    end if;
    if tg_op = 'INSERT' then
      new.lancado_por := auth.uid();
    else
      new.lancado_por := old.lancado_por;
      new.lancado_em  := old.lancado_em;
    end if;
    -- valor de adicional / retrabalho / improdutivo é calculado pelo app no servidor (horas × valor-hora), nunca digitado
    if new.tipo <> 'tarefa' then
      new.valor_unitario := null;
      new.valor_total    := null;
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

  -- Item (tarefa / retrabalho): tarefa e local precisam ser da obra e combinar com o nível
  if new.tipo in ('tarefa', 'retrabalho') then
    select * into v_tarefa from tarefas_obra where id = new.tarefa_id;
    select * into v_local  from locais       where id = new.local_id;
    if v_tarefa.obra_id <> new.obra_id or v_local.obra_id <> new.obra_id then
      raise exception 'Tarefa e local precisam ser da mesma obra do lançamento.';
    end if;
    if not v_tarefa.ativa then
      raise exception 'A tarefa "%" está inativa.', v_tarefa.descricao;
    end if;
    if (v_tarefa.nivel = 'apto'      and v_local.tipo <> 'apto')
    or (v_tarefa.nivel = 'pavimento' and v_local.tipo <> 'pavimento')
    or (v_tarefa.nivel = 'torre'     and v_local.tipo <> 'torre') then
      raise exception 'A tarefa "%" é lançada por %, mas o local escolhido é %.', v_tarefa.descricao, v_tarefa.nivel, v_local.tipo;
    end if;
  end if;

  -- Travamento: o mesmo item não passa de 100% (só pagar de novo como retrabalho)
  if new.tipo = 'tarefa' and new.status not in ('cancelado', 'recusado') then
    perform pg_advisory_xact_lock(new.tarefa_id, new.local_id);
    select coalesce(sum(percentual), 0) into v_ja
    from lancamentos
    where tipo = 'tarefa'
      and tarefa_id = new.tarefa_id
      and local_id = new.local_id
      and status not in ('cancelado', 'recusado')
      and id <> coalesce(new.id, -1);
    if v_ja + new.percentual > 100 then
      raise exception 'Este item já tem % lançado. Só cabem mais %. Para pagar de novo, lance como retrabalho.',
        v_ja || '%', (100 - v_ja) || '%'
        using errcode = 'P0001';
    end if;

    -- Valor = preço vigente × quantidade × peso do local × %
    v_preco := preco_vigente(new.tarefa_id, (new.inicio at time zone 'America/Sao_Paulo')::date);
    if v_preco is null then
      raise exception 'A tarefa "%" não tem preço vigente em %.', v_tarefa.descricao, (new.inicio at time zone 'America/Sao_Paulo')::date;
    end if;
    new.valor_unitario := v_preco;
    new.valor_total := round(v_preco * new.quantidade * v_local.peso * new.percentual / 100.0, 2);
  end if;

  return new;
end $$;

create trigger validar before insert or update on lancamentos
  for each row execute function validar_lancamento();

-- Mantém período/ativo dos colaboradores em dia com o lançamento
create function sincronizar_colaboradores() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lancamento_colaboradores
     set periodo = tstzrange(new.inicio, new.termino, '[)'),
         ativo   = new.status not in ('cancelado', 'recusado'),
         valor   = case when new.valor_total is null then valor
                        else round(new.valor_total * participacao / 100.0, 2) end
   where lancamento_id = new.id;
  return new;
end $$;

create trigger sincronizar after update of inicio, termino, status, valor_total on lancamentos
  for each row execute function sincronizar_colaboradores();

create function preparar_colaborador() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l lancamentos;
begin
  select * into l from lancamentos where id = new.lancamento_id;
  if not eh_gestor() and not pode_ver_obra(l.obra_id) then
    raise exception 'Você não tem acesso a esta obra.';
  end if;
  if l.status in ('aprovado', 'fechado') and not eh_gestor() then
    raise exception 'Lançamento aprovado só pode ser alterado pelo gestor.';
  end if;
  new.periodo := tstzrange(l.inicio, l.termino, '[)');
  new.ativo   := l.status not in ('cancelado', 'recusado');
  if l.valor_total is not null then
    new.valor := round(l.valor_total * new.participacao / 100.0, 2);
  end if;
  return new;
end $$;

create trigger preparar before insert or update of participacao, lancamento_id on lancamento_colaboradores
  for each row execute function preparar_colaborador();

-- A soma das participações de um lançamento é 100% (checada no fim da transação)
create function conferir_participacoes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id   bigint := coalesce(new.lancamento_id, old.lancamento_id);
  v_soma numeric;
begin
  if not exists (select 1 from lancamentos where id = v_id) then
    return null;
  end if;
  select coalesce(sum(participacao), 0) into v_soma from lancamento_colaboradores where lancamento_id = v_id;
  if v_soma <> 100 then
    raise exception 'A divisão entre os colaboradores precisa somar 100%% (hoje soma %).', round(v_soma, 2) || '%';
  end if;
  return null;
end $$;

create constraint trigger soma_100 after insert or update or delete on lancamento_colaboradores
  deferrable initially deferred
  for each row execute function conferir_participacoes();

-- =============================================================================
-- RLS
-- =============================================================================
alter table usuarios                 enable row level security;
alter table obras                    enable row level security;
alter table usuario_obra             enable row level security;
alter table funcoes                  enable row level security;
alter table obra_funcao_valor        enable row level security;
alter table locais                   enable row level security;
alter table servicos                 enable row level security;
alter table tarefas_obra             enable row level security;
alter table precos                   enable row level security;
alter table colaboradores            enable row level security;
alter table salarios                 enable row level security;
alter table competencias             enable row level security;
alter table lancamentos              enable row level security;
alter table lancamento_colaboradores enable row level security;
alter table alertas_colaborador      enable row level security;
alter table historico                enable row level security;

-- Usuários: todos veem nomes (para mostrar quem lançou); só o gestor cadastra
create policy ler      on usuarios for select to authenticated using (id = auth.uid() or eh_usuario());
create policy gestor   on usuarios for all    to authenticated using (eh_gestor()) with check (eh_gestor());

-- Obras e vínculos
create policy ler      on obras        for select to authenticated using (pode_ver_obra(id));
create policy gestor   on obras        for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on usuario_obra for select to authenticated using (usuario_id = auth.uid() or eh_gestor());
create policy gestor   on usuario_obra for all    to authenticated using (eh_gestor()) with check (eh_gestor());

-- Catálogos gerais
create policy ler      on funcoes  for select to authenticated using (eh_usuario());
create policy gestor   on funcoes  for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on servicos for select to authenticated using (eh_usuario());
create policy gestor   on servicos for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on competencias for select to authenticated using (eh_usuario());
create policy gestor   on competencias for all    to authenticated using (eh_gestor()) with check (eh_gestor());

-- Dados da obra: lê quem vê a obra; escreve o gestor
create policy ler      on obra_funcao_valor for select to authenticated using (pode_ver_obra(obra_id));
create policy gestor   on obra_funcao_valor for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on locais            for select to authenticated using (pode_ver_obra(obra_id));
create policy gestor   on locais            for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on tarefas_obra      for select to authenticated using (pode_ver_obra(obra_id));
create policy gestor   on tarefas_obra      for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on precos            for select to authenticated
  using (exists (select 1 from tarefas_obra t where t.id = tarefa_id and pode_ver_obra(t.obra_id)));
create policy gestor   on precos            for all    to authenticated using (eh_gestor()) with check (eh_gestor());

-- Colaboradores: o líder escolhe qualquer ativo (CC 951 é flexível); salário só dos que trabalharam nas obras dele (D12)
create policy ler      on colaboradores for select to authenticated using ((ativo and eh_usuario()) or eh_gestor());
create policy gestor   on colaboradores for all    to authenticated using (eh_gestor()) with check (eh_gestor());
create policy ler      on salarios      for select to authenticated
  using (eh_gestor() or colaborador_id in (select colaboradores_visiveis()));
create policy gestor   on salarios      for all    to authenticated using (eh_gestor()) with check (eh_gestor());

-- Lançamentos: as regras finas de status ficam no gatilho validar_lancamento
create policy ler      on lancamentos for select to authenticated using (eh_gestor() or pode_ver_lancamento(id, obra_id));
create policy lancar   on lancamentos for insert to authenticated with check (pode_ver_obra(obra_id));
create policy editar   on lancamentos for update to authenticated using (pode_ver_obra(obra_id)) with check (pode_ver_obra(obra_id));
-- sem policy de delete: nada é apagado (cancelar = status 'cancelado')

create policy ler      on lancamento_colaboradores for select to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and (eh_gestor() or pode_ver_lancamento(l.id, l.obra_id))));
create policy lancar   on lancamento_colaboradores for insert to authenticated
  with check (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_obra(l.obra_id)));
create policy editar   on lancamento_colaboradores for update to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_obra(l.obra_id)));
create policy remover  on lancamento_colaboradores for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_ver_obra(l.obra_id)));

create policy ler      on alertas_colaborador for select to authenticated
  using (eh_gestor() or colaborador_id in (select colaboradores_visiveis()));
create policy gestor   on alertas_colaborador for all    to authenticated using (eh_gestor()) with check (eh_gestor());

create policy ler      on historico for select to authenticated using (eh_gestor());

-- =============================================================================
-- Visões úteis
-- =============================================================================
-- Preço atual de cada tarefa
create view tarefas_com_preco with (security_invoker = true) as
select t.*,
       preco_vigente(t.id, current_date) as preco_atual
from tarefas_obra t;

-- Quanto de cada item já foi executado (para colorir a grade)
create view execucao_itens with (security_invoker = true) as
select l.obra_id, l.tarefa_id, l.local_id,
       sum(l.percentual)                                   as percentual,
       bool_or(l.status = 'em_execucao')                   as em_execucao,
       bool_and(l.status in ('aprovado', 'fechado'))       as aprovado
from lancamentos l
where l.tipo = 'tarefa' and l.status not in ('cancelado', 'recusado')
group by l.obra_id, l.tarefa_id, l.local_id;

-- Valor-hora por obra e função (vigente hoje)
create view valor_hora_funcao with (security_invoker = true) as
select distinct on (v.obra_id, v.funcao_id)
       v.obra_id, v.funcao_id, f.nome as funcao,
       v.salario_referencia,
       round(v.salario_referencia / 22, 2)        as diaria,
       round(v.salario_referencia / 22 / 8.8, 2)  as valor_hora,
       v.vigente_desde
from obra_funcao_valor v
join funcoes f on f.id = v.funcao_id
where v.vigente_desde <= current_date
order by v.obra_id, v.funcao_id, v.vigente_desde desc;

-- =============================================================================
-- Assistente de locais: gera torre → pavimentos → aptos
--   numeração: pavimento × 100 + índice (ex.: 1503), com sufixo opcional (ex.: 'A' → 1503A)
-- =============================================================================
create function gerar_torre(
  p_obra          int,
  p_torre         text,
  p_pav_inicial   int,
  p_pav_final     int,
  p_aptos_por_pav int,
  p_sufixo        text default '',
  p_pesos         jsonb default '{}'::jsonb      -- ex.: {"3": 0.5}
) returns int
language plpgsql security invoker set search_path = public as $$
declare
  v_torre int;
  v_pav   int;
  v_n     int;
  v_peso  numeric;
begin
  if not eh_gestor() then
    raise exception 'Só o gestor cadastra locais.';
  end if;
  if p_pav_final < p_pav_inicial or p_aptos_por_pav < 1 then
    raise exception 'Pavimentos ou aptos por pavimento inválidos.';
  end if;

  insert into locais (obra_id, pai_id, tipo, nome, ordem)
  values (p_obra, null, 'torre', p_torre,
          coalesce((select max(ordem) + 1 from locais where obra_id = p_obra and pai_id is null), 1))
  returning id into v_torre;

  for v_pav in p_pav_inicial .. p_pav_final loop
    v_peso := coalesce((p_pesos ->> v_pav::text)::numeric, 1);
    insert into locais (obra_id, pai_id, tipo, nome, ordem, peso)
    values (p_obra, v_torre, 'pavimento', v_pav || 'º Pavimento', v_pav, v_peso)
    returning id into v_n;

    insert into locais (obra_id, pai_id, tipo, nome, ordem)
    select p_obra, v_n, 'apto', (v_pav * 100 + i)::text || coalesce(p_sufixo, ''), i
    from generate_series(1, p_aptos_por_pav) i;
  end loop;

  return v_torre;
end $$;

-- =============================================================================
-- Permissões da API (o projeto não concede acesso automático a tabelas novas)
--   anon (sem login): nada.  authenticated (logado): o que o RLS acima deixar.
-- =============================================================================
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from public, anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

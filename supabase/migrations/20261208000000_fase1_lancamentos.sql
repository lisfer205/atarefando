-- =============================================================================
-- Atarefando — Fase 1: lançamento com vários locais, valores por hora e divisão padrão
--
-- Mudanças:
--   * um lançamento (quem, quando) passa a ter vários ITENS (tarefa + local + %):
--     "1501 a 1504" num lançamento só, sem os colaboradores se sobreporem a si mesmos;
--   * a trava de 100% por item passa para lancamento_itens;
--   * valores sempre calculados no banco (ninguém digita):
--       tarefa      = preço vigente × peso do local × %   (dividido pela participação)
--       adicional e retrabalho = horas × valor-hora da função na obra, por colaborador (D6, D7)
--       improdutivo = 0;  prêmio = valor informado pelo gestor
--   * horas = término − início, menos o almoço (12:00–13:00);
--   * divisão padrão 60% oficiais / 40% ajudantes (D4, D4b);
--   * RPCs lancar() e concluir_lancamento(), que gravam tudo numa transação só.
-- =============================================================================

-- Só roda com a tabela de lançamentos vazia (a estrutura muda)
do $$ begin
  if exists (select 1 from lancamentos) then
    raise exception 'Há lançamentos gravados: esta migração reestrutura a tabela e precisa ser revista.';
  end if;
end $$;

drop view execucao_itens;
drop trigger validar on lancamentos;
drop trigger sincronizar on lancamentos;
drop trigger soma_100 on lancamento_colaboradores;
drop function conferir_participacoes();

alter table lancamentos
  drop constraint item_obrigatorio,
  drop constraint tarefa_tem_percentual,
  drop column tarefa_id,
  drop column local_id,
  drop column percentual,
  drop column unidades,
  drop column quantidade,
  drop column valor_unitario,
  add column horas numeric(6,2);

-- adicional, retrabalho e improdutivo não têm participação (cada um recebe pelas próprias horas)
alter table lancamento_colaboradores alter column participacao drop not null;

-- -----------------------------------------------------------------------------
-- Itens do lançamento: o que foi feito e onde
-- -----------------------------------------------------------------------------
create table lancamento_itens (
  id             bigserial primary key,
  lancamento_id  bigint not null references lancamentos on delete cascade,
  tarefa_id      int not null references tarefas_obra,
  local_id       int not null references locais,
  percentual     smallint check (percentual between 1 and 100),   -- D3 (só tarefa)
  quantidade     numeric(10,3) not null default 1 check (quantidade > 0),
  valor_unitario numeric(12,2),
  valor          numeric(12,2),
  -- cópias do lançamento mantidas por gatilho, usadas na trava
  tipo           tipo_lancamento not null,
  ativo          boolean not null default true,
  unique (lancamento_id, tarefa_id, local_id)
);
create index on lancamento_itens (tarefa_id, local_id) where tipo = 'tarefa' and ativo;
create index on lancamento_itens (lancamento_id);

create trigger hist after insert or update or delete on lancamento_itens for each row execute function registrar_historico();

-- -----------------------------------------------------------------------------
-- Locais com o caminho legível ("Torre A · 1503") e a torre de cada um
-- -----------------------------------------------------------------------------
create view locais_completos with (security_invoker = true) as
select l.id, l.obra_id, l.pai_id, l.tipo, l.nome, l.ordem, l.peso, l.ativo,
       case when l.tipo = 'torre' then l.id
            when p.tipo = 'torre' then p.id
            when a.tipo = 'torre' then a.id end                      as torre_id,
       case when l.tipo = 'apto' then concat_ws(' · ', a.nome, l.nome)
            else concat_ws(' · ', a.nome, p.nome, l.nome) end         as caminho
from locais l
left join locais p on p.id = l.pai_id
left join locais a on a.id = p.pai_id;

-- -----------------------------------------------------------------------------
-- Horas e valores
-- -----------------------------------------------------------------------------
-- Horas entre início e término, descontando o almoço (12:00–13:00, horário de Brasília)
create function horas_uteis(i timestamptz, t timestamptz) returns numeric
language sql stable strict set search_path = public as $$
  select round(greatest(0,
           extract(epoch from (t - i))
           - coalesce((
               select sum(greatest(0, extract(epoch from
                        least(t, (d::date + time '13:00') at time zone 'America/Sao_Paulo')
                      - greatest(i, (d::date + time '12:00') at time zone 'America/Sao_Paulo'))))
               from generate_series((i at time zone 'America/Sao_Paulo')::date::timestamp,
                                    (t at time zone 'America/Sao_Paulo')::date::timestamp, interval '1 day') d), 0)
         ) / 3600.0, 2)
$$;

-- Valor-hora da função na obra numa data (D6c: salário ÷ 22 ÷ 8,8, sem PIV)
create function valor_hora(p_obra int, p_funcao smallint, d date) returns numeric
language sql stable set search_path = public as $$
  select round(salario_referencia / 22 / 8.8, 2)
  from obra_funcao_valor
  where obra_id = p_obra and funcao_id = p_funcao and vigente_desde <= d
  order by vigente_desde desc
  limit 1
$$;

-- Quanto cabe a um colaborador num lançamento
create function valor_do_colaborador(l lancamentos, p_colab int, p_participacao numeric) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare
  v_funcao smallint;
  v_nome   text;
  v_vh     numeric;
begin
  if l.tipo in ('tarefa', 'premio') then
    return case when l.valor_total is null or p_participacao is null then null
                else round(l.valor_total * p_participacao / 100.0, 2) end;
  elsif l.tipo = 'improdutivo' then
    return 0;
  end if;

  -- adicional e retrabalho: horas × valor-hora da função do colaborador na obra
  select funcao_id, nome into v_funcao, v_nome from colaboradores where id = p_colab;
  if v_funcao is null then
    raise exception 'O colaborador % está sem função cadastrada.', v_nome;
  end if;
  v_vh := valor_hora(l.obra_id, v_funcao, (l.inicio at time zone 'America/Sao_Paulo')::date);
  if v_vh is null then
    raise exception 'A função % não tem valor definido nesta obra (aba "Valor por função").',
      (select nome from funcoes where id = v_funcao);
  end if;
  return case when l.horas is null then null else round(l.horas * v_vh, 2) end;
end $$;

-- Divisão padrão (D4/D4b): 60% entre os oficiais e 40% entre os ajudantes;
-- se só há um grupo, 100% dividido igualmente. O primeiro absorve o arredondamento.
create function divisao_padrao(p_colabs int[]) returns table (colaborador_id int, participacao numeric)
language sql stable security definer set search_path = public as $$
  with c as (
    select x.id, x.ord, coalesce(f.grupo_divisao, 'oficial') as g
    from unnest(p_colabs) with ordinality as x(id, ord)
    left join colaboradores co on co.id = x.id
    left join funcoes f on f.id = co.funcao_id
  ), n as (
    select count(*) filter (where g = 'oficial') as nof, count(*) filter (where g = 'ajudante') as naj from c
  ), b as (
    select c.id, c.ord,
           round(case when n.nof = 0 or n.naj = 0 then 100.0 / (n.nof + n.naj)
                      when c.g = 'oficial' then 60.0 / n.nof
                      else 40.0 / n.naj end, 2) as p
    from c, n
  )
  select b.id, b.p + case when b.ord = 1 then 100 - (select sum(p) from b) else 0 end
  from b order by b.ord
$$;

-- =============================================================================
-- Gatilhos do lançamento
-- =============================================================================
create or replace function validar_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_gestor boolean := eh_gestor();
  v_comp   competencias;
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

  -- Aprovar e recusar: só o que foi concluído
  if new.status in ('aprovado', 'recusado') and (tg_op = 'INSERT' or old.status <> new.status)
     and (tg_op = 'INSERT' or old.status <> 'concluido') then
    raise exception 'Só lançamentos concluídos podem ser aprovados ou recusados.';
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

create trigger validar before insert or update on lancamentos
  for each row execute function validar_lancamento();

-- Mantém colaboradores e itens em dia com o lançamento
create or replace function sincronizar_colaboradores() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_ativo boolean := new.status not in ('cancelado', 'recusado');
begin
  update lancamento_colaboradores
     set periodo = tstzrange(new.inicio, new.termino, '[)'),
         ativo   = v_ativo,
         valor   = valor_do_colaborador(new, colaborador_id, participacao)
   where lancamento_id = new.id;

  update lancamento_itens set ativo = v_ativo
   where lancamento_id = new.id and ativo <> v_ativo;

  -- mudou o dia do início: o preço vigente pode ser outro
  if (new.inicio at time zone 'America/Sao_Paulo')::date <> (old.inicio at time zone 'America/Sao_Paulo')::date then
    update lancamento_itens set percentual = percentual where lancamento_id = new.id;
  end if;
  return new;
end $$;

create trigger sincronizar after update of inicio, termino, status, valor_total on lancamentos
  for each row execute function sincronizar_colaboradores();

-- Colaborador do lançamento: período, ativo, participação e valor
create or replace function preparar_colaborador() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  l lancamentos;
begin
  select * into l from lancamentos where id = new.lancamento_id;
  if not eh_gestor() then
    if not pode_ver_obra(l.obra_id) then
      raise exception 'Você não tem acesso a esta obra.';
    end if;
    if l.status in ('aprovado', 'fechado') then
      raise exception 'Lançamento aprovado só pode ser alterado pelo gestor.';
    end if;
  end if;
  if l.status = 'fechado' then
    raise exception 'Lançamento % já está fechado na competência.', l.id;
  end if;
  if tg_op = 'INSERT' and not exists (select 1 from colaboradores where id = new.colaborador_id and ativo) then
    raise exception 'Colaborador inativo não pode ser lançado.';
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

drop trigger preparar on lancamento_colaboradores;
create trigger preparar before insert or update of participacao, lancamento_id, colaborador_id on lancamento_colaboradores
  for each row execute function preparar_colaborador();

-- Entrou ou saiu alguém de um adicional/retrabalho: recalcula o total
create function totalizar_por_colaborador() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lancamentos set valor_total = null
   where id = coalesce(new.lancamento_id, old.lancamento_id) and tipo in ('adicional', 'retrabalho');
  return null;
end $$;

create trigger totalizar after insert or delete or update of participacao on lancamento_colaboradores
  for each row execute function totalizar_por_colaborador();

-- Item: consistência, trava do 100% e valor
create function validar_item() returns trigger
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
  if not eh_gestor() then
    if not pode_ver_obra(l.obra_id) then
      raise exception 'Você não tem acesso a esta obra.';
    end if;
    if l.status in ('aprovado', 'fechado') then
      raise exception 'Lançamento aprovado só pode ser alterado pelo gestor.';
    end if;
    -- quantidade é sempre 1 para quem não é gestor
    new.quantidade := case when tg_op = 'INSERT' then 1 else old.quantidade end;
  end if;
  if l.status = 'fechado' then
    raise exception 'Lançamento % já está fechado na competência.', l.id;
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

    -- Trava: o mesmo item não passa de 100% (pagar de novo só como retrabalho)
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

    -- Valor = preço vigente × quantidade × peso do local × %
    v_dia := (l.inicio at time zone 'America/Sao_Paulo')::date;
    v_preco := preco_vigente(new.tarefa_id, v_dia);
    if v_preco is null then
      raise exception 'A tarefa "%" não tem preço vigente em %.', v_tarefa.descricao, to_char(v_dia, 'DD/MM/YYYY');
    end if;
    new.valor_unitario := v_preco;
    new.valor := round(v_preco * new.quantidade * v_local.peso * new.percentual / 100.0, 2);
  else
    -- retrabalho: o item só diz o que foi refeito; o valor é pelas horas
    new.percentual := null;
    new.valor_unitario := null;
    new.valor := null;
  end if;
  return new;
end $$;

create trigger validar before insert or update on lancamento_itens
  for each row execute function validar_item();

-- Item mudou: recalcula o total da tarefa
create function totalizar_por_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lancamentos set valor_total = null
   where id = coalesce(new.lancamento_id, old.lancamento_id) and tipo = 'tarefa';
  return null;
end $$;

create trigger totalizar after insert or delete or update of percentual, quantidade on lancamento_itens
  for each row execute function totalizar_por_item();

-- No fim da transação: tem colaborador, a divisão soma 100% e tarefa/retrabalho têm local
create function conferir_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id   bigint := coalesce(to_jsonb(new) ->> 'lancamento_id', to_jsonb(new) ->> 'id',
                            to_jsonb(old) ->> 'lancamento_id', to_jsonb(old) ->> 'id')::bigint;
  l      lancamentos;
  v_n    int;
  v_soma numeric;
begin
  select * into l from lancamentos where id = v_id;
  if not found then
    return null;
  end if;
  select count(*), coalesce(sum(participacao), 0) into v_n, v_soma
  from lancamento_colaboradores where lancamento_id = v_id;
  if v_n = 0 then
    raise exception 'Escolha pelo menos um colaborador.';
  end if;
  if l.tipo in ('tarefa', 'premio') and v_soma <> 100 then
    raise exception 'A divisão entre os colaboradores precisa somar 100%% (hoje soma %).', round(v_soma, 2) || '%';
  end if;
  if l.tipo in ('tarefa', 'retrabalho') and not exists (select 1 from lancamento_itens where lancamento_id = v_id) then
    raise exception 'Escolha pelo menos um local.';
  end if;
  return null;
end $$;

create constraint trigger conferir after insert on lancamentos
  deferrable initially deferred for each row execute function conferir_lancamento();
create constraint trigger conferir after insert or update or delete on lancamento_colaboradores
  deferrable initially deferred for each row execute function conferir_lancamento();
create constraint trigger conferir after delete on lancamento_itens
  deferrable initially deferred for each row execute function conferir_lancamento();

-- =============================================================================
-- RLS dos itens (mesma lógica dos colaboradores do lançamento)
-- =============================================================================
alter table lancamento_itens enable row level security;
create policy ler     on lancamento_itens for select to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and (eh_gestor() or pode_ver_lancamento(l.id, l.obra_id))));
create policy lancar  on lancamento_itens for insert to authenticated
  with check (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_obra(l.obra_id)));
create policy editar  on lancamento_itens for update to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and pode_ver_obra(l.obra_id)));
create policy remover on lancamento_itens for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_ver_obra(l.obra_id)));

-- =============================================================================
-- Visões
-- =============================================================================
-- Quanto de cada item já foi executado (para colorir a grade)
create view execucao_itens with (security_invoker = true) as
select l.obra_id, i.tarefa_id, i.local_id,
       sum(i.percentual)::int                          as percentual,
       bool_or(l.status = 'em_execucao')               as em_execucao,
       bool_and(l.status in ('aprovado', 'fechado'))   as aprovado
from lancamento_itens i
join lancamentos l on l.id = i.lancamento_id
where i.tipo = 'tarefa' and i.ativo
group by l.obra_id, i.tarefa_id, i.local_id;

-- Lançamento com nomes, itens e colaboradores (para as telas e o relatório)
create view lancamentos_detalhe with (security_invoker = true) as
select l.*,
       o.nome  as obra_nome,
       o.sigla as obra_sigla,
       u.nome  as lancado_por_nome,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'id', i.id, 'tarefa_id', i.tarefa_id, 'tarefa', t.descricao, 'codigo', t.codigo,
                  'disciplina', t.disciplina, 'nivel', t.nivel,
                  'local_id', i.local_id, 'local', lc.caminho, 'percentual', i.percentual, 'valor', i.valor)
                  order by lc.torre_id, lc.pai_id, lc.ordem, lc.nome)
         from lancamento_itens i
         left join tarefas_obra t      on t.id = i.tarefa_id
         left join locais_completos lc on lc.id = i.local_id
         where i.lancamento_id = l.id), '[]'::jsonb) as itens,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'id', c.colaborador_id, 'nome', co.nome, 'matricula', co.matricula, 'funcao', f.nome,
                  'participacao', c.participacao, 'valor', c.valor)
                  order by co.nome)
         from lancamento_colaboradores c
         left join colaboradores co on co.id = c.colaborador_id
         left join funcoes f        on f.id = co.funcao_id
         where c.lancamento_id = l.id), '[]'::jsonb) as colaboradores
from lancamentos l
left join obras o    on o.id = l.obra_id
left join usuarios u on u.id = l.lancado_por;

-- =============================================================================
-- RPCs (uma transação: o lançamento, os itens e os colaboradores entram juntos)
-- =============================================================================
-- p = { tipo, obra_id, inicio, termino?, descricao?, causa?, motivo_improdutivo?, valor_total? (prêmio),
--       itens: [{tarefa_id, local_id, percentual}], colaboradores: [{id, participacao?}] }
-- Sem término = em execução; com término = concluído. Sem participação = divisão padrão 60/40.
create function lancar(p jsonb) returns bigint
language plpgsql security invoker set search_path = public as $$
declare
  v_id     bigint;
  v_tipo   tipo_lancamento := (p ->> 'tipo')::tipo_lancamento;
  v_partes jsonb := coalesce(p -> 'colaboradores', '[]'::jsonb);
  v_colabs int[];
begin
  select array_agg((c ->> 'id')::int order by o) into v_colabs
  from jsonb_array_elements(v_partes) with ordinality as x(c, o);
  if v_colabs is null then
    raise exception 'Escolha pelo menos um colaborador.';
  end if;
  if (select count(distinct x) from unnest(v_colabs) x) <> cardinality(v_colabs) then
    raise exception 'Há colaborador repetido no lançamento.';
  end if;
  if v_tipo in ('tarefa', 'retrabalho') and jsonb_array_length(coalesce(p -> 'itens', '[]'::jsonb)) = 0 then
    raise exception 'Escolha pelo menos um local.';
  end if;

  insert into lancamentos (tipo, obra_id, inicio, termino, status, descricao, causa, motivo_improdutivo,
                           lancamento_original_id, valor_total)
  values (v_tipo, (p ->> 'obra_id')::int, (p ->> 'inicio')::timestamptz, nullif(p ->> 'termino', '')::timestamptz,
          case when nullif(p ->> 'termino', '') is null then 'em_execucao' else 'concluido' end::status_lancamento,
          nullif(trim(p ->> 'descricao'), ''), nullif(trim(p ->> 'causa'), ''), nullif(trim(p ->> 'motivo_improdutivo'), ''),
          (p ->> 'lancamento_original_id')::bigint, (p ->> 'valor_total')::numeric)
  returning id into v_id;

  insert into lancamento_itens (lancamento_id, tarefa_id, local_id, percentual)
  select v_id, (i ->> 'tarefa_id')::int, (i ->> 'local_id')::int, (i ->> 'percentual')::smallint
  from jsonb_array_elements(coalesce(p -> 'itens', '[]'::jsonb)) i;

  if v_tipo in ('tarefa', 'premio')
     and exists (select 1 from jsonb_array_elements(v_partes) c where nullif(c ->> 'participacao', '') is null) then
    insert into lancamento_colaboradores (lancamento_id, colaborador_id, participacao)
    select v_id, d.colaborador_id, d.participacao from divisao_padrao(v_colabs) d;
  else
    insert into lancamento_colaboradores (lancamento_id, colaborador_id, participacao)
    select v_id, (c ->> 'id')::int, nullif(c ->> 'participacao', '')::numeric
    from jsonb_array_elements(v_partes) c;
  end if;

  return v_id;
end $$;

-- Conclui uma tarefa aberta. p_itens = [{id, percentual}]: percentual 0 = não fez aquele local (sai do lançamento)
create function concluir_lancamento(p_id bigint, p_termino timestamptz, p_itens jsonb default '[]'::jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not exists (select 1 from lancamentos where id = p_id and status = 'em_execucao') then
    raise exception 'Este lançamento não está mais em execução.';
  end if;

  delete from lancamento_itens i
   using jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) x
   where i.id = (x ->> 'id')::bigint and i.lancamento_id = p_id and coalesce((x ->> 'percentual')::int, 0) = 0;

  update lancamento_itens i set percentual = (x ->> 'percentual')::smallint
    from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) x
   where i.id = (x ->> 'id')::bigint and i.lancamento_id = p_id and (x ->> 'percentual')::int > 0
     and i.percentual is distinct from (x ->> 'percentual')::smallint;

  update lancamentos set termino = p_termino, status = 'concluido' where id = p_id;
end $$;

-- =============================================================================
-- Permissões da API para os objetos novos
-- =============================================================================
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

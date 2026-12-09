-- =============================================================================
-- Expediente, edição na aprovação e lançamento em lote
--
--   * Expediente (horário de Brasília): seg–qui 07:00–17:00, sex 07:00–16:00, almoço 12:00–13:12
--     → 8,8 h por dia de seg a qui e 7,8 h na sexta.
--     horas      = término − início, menos o almoço (12:00–13:12 de todo dia)
--     horas_fora = a parte de "horas" fora do expediente (antes das 7:00, depois das 17:00/16:00,
--                  sábado e domingo). O valor do adicional/retrabalho continua pelas horas totais;
--                  a hora extra fica com o DP. Feriados ainda não são considerados.
--   * editar_lancamento(): quem aprova corrige um lançamento concluído (serviço, locais, %,
--     equipe e divisão, início e término). Tudo é recalculado e o histórico guarda o antes.
--   * lancar_lote(): grava vários lançamentos numa transação só (passar o papel para o app);
--     se uma linha tiver problema, nada é gravado e o erro diz qual é a linha.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Horas
-- -----------------------------------------------------------------------------
-- Trechos de trabalho do expediente num dia (vazio no sábado e no domingo)
create function expediente_do_dia(d date) returns table (ini timestamptz, fim timestamptz)
language sql stable set search_path = public as $$
  select (d + j.a) at time zone 'America/Sao_Paulo', (d + j.b) at time zone 'America/Sao_Paulo'
  from (values (time '07:00', time '12:00'),
               (time '13:12', case when extract(isodow from d) = 5 then time '16:00' else time '17:00' end)) j(a, b)
  where extract(isodow from d) between 1 and 5
$$;

-- Horas entre início e término, descontando o almoço (12:00–13:12)
create or replace function horas_uteis(i timestamptz, t timestamptz) returns numeric
language sql stable strict set search_path = public as $$
  select round(greatest(0,
           extract(epoch from (t - i))
           - coalesce((
               select sum(greatest(0, extract(epoch from
                        least(t, (d::date + time '13:12') at time zone 'America/Sao_Paulo')
                      - greatest(i, (d::date + time '12:00') at time zone 'America/Sao_Paulo'))))
               from generate_series((i at time zone 'America/Sao_Paulo')::date::timestamp,
                                    (t at time zone 'America/Sao_Paulo')::date::timestamp, interval '1 day') d), 0)
         ) / 3600.0, 2)
$$;

-- Horas dentro do expediente
create function horas_expediente(i timestamptz, t timestamptz) returns numeric
language sql stable strict set search_path = public as $$
  select round(coalesce((
           select sum(greatest(0, extract(epoch from least(t, e.fim) - greatest(i, e.ini))))
           from generate_series((i at time zone 'America/Sao_Paulo')::date::timestamp,
                                (t at time zone 'America/Sao_Paulo')::date::timestamp, interval '1 day') d,
                expediente_do_dia(d::date) e), 0) / 3600.0, 2)
$$;

alter table lancamentos add column horas_fora numeric(8,2);

-- roda depois do "validar" (ordem alfabética), que já calculou as horas
create function calcular_horas_fora() returns trigger
language plpgsql set search_path = public as $$
begin
  new.horas_fora := case when new.termino is null then null
                         else greatest(0, new.horas - horas_expediente(new.inicio, new.termino)) end;
  return new;
end $$;
create trigger validar_horas before insert or update on lancamentos
  for each row execute function calcular_horas_fora();

-- recalcula o que já existe (só as horas; nenhum valor de tarefa depende delas)
alter table lancamentos disable trigger user;
update lancamentos set horas = horas_uteis(inicio, termino),
                       horas_fora = greatest(0, horas_uteis(inicio, termino) - horas_expediente(inicio, termino))
 where termino is not null;
alter table lancamentos enable trigger user;

-- a visão passa a trazer as horas fora do expediente (coluna nova no fim)
create or replace view lancamentos_detalhe with (security_invoker = true) as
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
         where c.lancamento_id = l.id), '[]'::jsonb) as colaboradores,
       l.horas_fora
from lancamentos l
left join obras o    on o.id = l.obra_id
left join usuarios u on u.id = l.lancado_por;

-- -----------------------------------------------------------------------------
-- Editar na aprovação
-- -----------------------------------------------------------------------------
-- p = { inicio, termino, descricao?, causa?, motivo_improdutivo?, valor_total? (prêmio),
--       itens: [{tarefa_id, local_id, percentual}], colaboradores: [{id, participacao?}] }
-- Tipo e obra não mudam. Itens e colaboradores que continuam são atualizados (o histórico
-- mostra o antes e o depois); os que saem são apagados e os novos, inseridos.
create function editar_lancamento(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  l        lancamentos;
  v_partes jsonb := coalesce(p -> 'colaboradores', '[]'::jsonb);
  v_itens  jsonb := coalesce(p -> 'itens', '[]'::jsonb);
  v_colabs int[];
begin
  select * into l from lancamentos where id = p_id for update;
  if not found or not pode_ver_obra(l.obra_id) then
    raise exception 'Lançamento % não encontrado.', p_id;
  end if;
  if not tem('aprovar') then
    raise exception 'Só quem aprova pode editar um lançamento concluído.';
  end if;
  if l.status <> 'concluido' then
    raise exception 'Só lançamentos concluídos (aguardando aprovação) podem ser editados. Este está %.', l.status;
  end if;
  if nullif(p ->> 'termino', '') is null then
    raise exception 'Informe o término.';
  end if;

  select array_agg((c ->> 'id')::int order by o) into v_colabs
  from jsonb_array_elements(v_partes) with ordinality as x(c, o);
  if v_colabs is null then
    raise exception 'Escolha pelo menos um colaborador.';
  end if;
  if (select count(distinct x) from unnest(v_colabs) x) <> cardinality(v_colabs) then
    raise exception 'Há colaborador repetido no lançamento.';
  end if;
  if l.tipo in ('tarefa', 'retrabalho') and jsonb_array_length(v_itens) = 0 then
    raise exception 'Escolha pelo menos um local.';
  end if;
  if l.tipo not in ('tarefa', 'retrabalho') then
    v_itens := '[]'::jsonb;
  end if;

  -- primeiro sai o que não fica (itens e colaboradores), para não esbarrar no horário novo
  delete from lancamento_itens i
   where i.lancamento_id = p_id
     and not exists (select 1 from jsonb_array_elements(v_itens) x
                      where (x ->> 'tarefa_id')::int = i.tarefa_id and (x ->> 'local_id')::int = i.local_id);
  delete from lancamento_colaboradores c
   where c.lancamento_id = p_id and c.colaborador_id <> all (v_colabs);

  update lancamentos
     set inicio = (p ->> 'inicio')::timestamptz,
         termino = (p ->> 'termino')::timestamptz,
         descricao = nullif(trim(p ->> 'descricao'), ''),
         causa = nullif(trim(p ->> 'causa'), ''),
         motivo_improdutivo = nullif(trim(p ->> 'motivo_improdutivo'), ''),
         valor_total = case when l.tipo = 'premio' then (p ->> 'valor_total')::numeric else valor_total end
   where id = p_id;

  -- itens que ficaram mudam o %; os novos entram
  update lancamento_itens i set percentual = (x ->> 'percentual')::smallint
    from jsonb_array_elements(v_itens) x
   where i.lancamento_id = p_id and (x ->> 'tarefa_id')::int = i.tarefa_id and (x ->> 'local_id')::int = i.local_id
     and i.percentual is distinct from (x ->> 'percentual')::smallint;
  insert into lancamento_itens (lancamento_id, tarefa_id, local_id, percentual)
  select p_id, (x ->> 'tarefa_id')::int, (x ->> 'local_id')::int, (x ->> 'percentual')::smallint
    from jsonb_array_elements(v_itens) x
   where not exists (select 1 from lancamento_itens i
                      where i.lancamento_id = p_id and i.tarefa_id = (x ->> 'tarefa_id')::int and i.local_id = (x ->> 'local_id')::int);

  -- sem participação em tarefa/prêmio = divisão padrão 60/40
  if l.tipo in ('tarefa', 'premio')
     and exists (select 1 from jsonb_array_elements(v_partes) c where nullif(c ->> 'participacao', '') is null) then
    select jsonb_agg(jsonb_build_object('id', d.colaborador_id, 'participacao', d.participacao))
      into v_partes from divisao_padrao(v_colabs) d;
  end if;

  update lancamento_colaboradores c set participacao = nullif(x ->> 'participacao', '')::numeric
    from jsonb_array_elements(v_partes) x
   where c.lancamento_id = p_id and c.colaborador_id = (x ->> 'id')::int
     and c.participacao is distinct from nullif(x ->> 'participacao', '')::numeric;
  insert into lancamento_colaboradores (lancamento_id, colaborador_id, participacao)
  select p_id, (x ->> 'id')::int, nullif(x ->> 'participacao', '')::numeric
    from jsonb_array_elements(v_partes) x
   where not exists (select 1 from lancamento_colaboradores c where c.lancamento_id = p_id and c.colaborador_id = (x ->> 'id')::int);

  -- recalcula o total com tudo no lugar
  update lancamentos set valor_total = valor_total where id = p_id;
end $$;

-- -----------------------------------------------------------------------------
-- Lançamento em lote
-- -----------------------------------------------------------------------------
-- p = [ {mesmo formato do lancar()}, ... ]  → ids na mesma ordem. Tudo ou nada.
create function lancar_lote(p jsonb) returns bigint[]
language plpgsql security invoker set search_path = public as $$
declare
  v_ids bigint[] := '{}';
  v_x   jsonb;
  v_n   int;
  v_det text;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) = 0 then
    raise exception 'O lote está vazio.';
  end if;
  for v_x, v_n in select x, o from jsonb_array_elements(p) with ordinality as t(x, o) loop
    begin
      v_ids := v_ids || lancar(v_x);
      -- confere já (equipe, divisão, locais) para o erro dizer a linha
      set constraints all immediate;
      set constraints all deferred;
    exception when others then
      get stacked diagnostics v_det = pg_exception_detail;
      raise exception 'Linha %: %', v_n, sqlerrm using detail = coalesce(v_det, '');
    end;
  end loop;
  return v_ids;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

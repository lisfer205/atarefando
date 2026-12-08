-- =============================================================================
-- Alas: um pavimento pode ser dividido em alas (ex.: Torre AB do Smart 36 tem
-- ala A e ala B; os aptos da ala A terminam em A, os da ala B em B).
-- A ala é um atributo do apto (agrupa e permite escolher a ala inteira no Lançar).
-- =============================================================================

alter table locais add column ala text;
alter table locais add constraint ala_so_em_apto check (ala is null or (tipo = 'apto' and length(trim(ala)) > 0));

-- criar_torre: cada apto pode vir como texto ("1501") ou objeto ({"nome": "1501A", "ala": "A"})
create or replace function criar_torre(p jsonb) returns int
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

    insert into locais (obra_id, pai_id, tipo, nome, ordem, ala)
    select v_obra, v_pav, 'apto', x.nome, x.o, x.ala
    from (
      select trim(case jsonb_typeof(a) when 'string' then a #>> '{}' else a ->> 'nome' end) as nome,
             case jsonb_typeof(a) when 'object' then nullif(trim(a ->> 'ala'), '') end    as ala,
             o
      from jsonb_array_elements(coalesce(r -> 'aptos', '[]'::jsonb)) with ordinality as e(a, o)
    ) x
    where x.nome <> '';
  end loop;

  return v_torre;
end $$;

-- a visão usada no Lançar passa a trazer a ala (coluna nova no fim)
create or replace view locais_completos with (security_invoker = true) as
select l.id, l.obra_id, l.pai_id, l.tipo, l.nome, l.ordem, l.peso, l.ativo,
       case when l.tipo = 'torre' then l.id
            when p.tipo = 'torre' then p.id
            when a.tipo = 'torre' then a.id end                      as torre_id,
       case when l.tipo = 'apto' then concat_ws(' · ', a.nome, l.nome)
            else concat_ws(' · ', a.nome, p.nome, l.nome) end         as caminho,
       l.ala
from locais l
left join locais p on p.id = l.pai_id
left join locais a on a.id = p.pai_id;

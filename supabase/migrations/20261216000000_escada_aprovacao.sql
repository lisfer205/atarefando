-- =============================================================================
-- C13. Escada de aprovação, sugestões de ajuste e registro de alterações
--
--   * Cada perfil tem um CARGO: membro, líder ou gestor (o perfil Gestor é sempre gestor).
--   * Lançamento concluído entra em aprovação numa ETAPA:
--       membro  → 'lider'  (se a obra tem líder ligado; senão 'gestor')
--       líder   → 'gestor'
--       gestor  → 'gestor'
--     O líder da obra aprova a etapa 'lider' (sobe para 'gestor'); o gestor dá a aprovação
--     final em qualquer etapa. Só a aprovação do gestor muda o status para 'aprovado'.
--     Devolver: etapa 'devolvido' com comentário; quem lançou corrige e reenvia.
--     Recusar: status 'recusado' (libera o saldo, como antes).
--   * Quem edita (pode_editar_lancamento):
--       quem lançou, enquanto ninguém acima aprovou;
--       o líder da obra, nos lançamentos dos membros, até o gestor aprovar;
--       o gestor, em qualquer lançamento em execução ou em aprovação.
--   * Aprovar, devolver, recusar e reenviar só pelas funções abaixo (marcam a transação com
--     atarefando.fluxo = on); o gatilho não deixa mudar etapa ou aprovação por UPDATE direto.
--   * Sugestões: correção de lançamento (proposta no formato do editar_lancamento, decidida
--     por quem pode editar) e ajuste na base da obra (texto e print, decidido pelo gestor).
--   * alteracoes_lancamento(): o histórico de um lançamento para quem pode vê-lo.
--   * A permissão "aprovar" sai do catálogo: quem aprova é decidido pelo cargo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Cargo no perfil
-- -----------------------------------------------------------------------------
alter table perfis add column cargo text not null default 'membro' check (cargo in ('membro', 'lider', 'gestor'));
update perfis set cargo = 'gestor' where tudo;
update perfis set cargo = 'lider' where nome = 'Líder';
alter table perfis add constraint perfil_gestor_tem_cargo_gestor check (not tudo or cargo = 'gestor');
grant insert (cargo), update (cargo) on perfis to authenticated;   -- a política "editar" exige gerenciar permissões

update perfis set permissoes = array_remove(permissoes, 'aprovar');
delete from permissoes where chave = 'aprovar';
update permissoes set ajuda = 'Sem esta, só os que a própria pessoa lançou. O líder da obra sempre mexe nos lançamentos dos membros.'
 where chave = 'andamento_outros';

insert into perfis (nome, cargo, permissoes) values
  ('Membro', 'membro', array['tela_lancar', 'tela_obras', 'lancar_tarefa', 'lancar_retrabalho', 'lancar_adicional',
                             'lancar_improdutivo', 'lancar_retroativo', 'ver_valores'])
on conflict (nome) do nothing;

create function cargo_de(p_usuario uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select p.cargo from usuarios u join perfis p on p.id = u.perfil_id
                    where u.id = p_usuario and u.ativo), 'membro')
$$;

create function meu_cargo() returns text
language sql stable security definer set search_path = public as $$
  select cargo_de(auth.uid())
$$;

create function sou_gestor() returns boolean
language sql stable security definer set search_path = public as $$
  select cargo_de(auth.uid()) = 'gestor'
$$;

-- líder ligado à obra (tela Usuários)
create function lider_da_obra(p_usuario uuid, p_obra int) returns boolean
language sql stable security definer set search_path = public as $$
  select cargo_de(p_usuario) = 'lider'
     and exists (select 1 from usuario_obra where usuario_id = p_usuario and obra_id = p_obra)
$$;

-- primeira etapa da aprovação de quem lançou
create function etapa_inicial(p_obra int, p_autor uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when cargo_de(p_autor) = 'membro'
               and exists (select 1 from usuario_obra uo join usuarios u on u.id = uo.usuario_id
                            join perfis p on p.id = u.perfil_id
                           where uo.obra_id = p_obra and u.ativo and p.cargo = 'lider' and u.id <> p_autor)
              then 'lider' else 'gestor' end
$$;

-- quem cadastra usuários (sem gerenciar permissões) não cria nem passa alguém para um cargo acima do seu
create function proteger_cargo() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_rank constant jsonb := '{"membro": 1, "lider": 2, "gestor": 3}';
begin
  if auth.uid() is null or tem('permissoes') then
    return new;
  end if;
  if (v_rank ->> (select cargo from perfis where id = new.perfil_id))::int > (v_rank ->> meu_cargo())::int then
    raise exception 'Você não pode dar a alguém um cargo acima do seu.';
  end if;
  return new;
end $$;
create trigger proteger_cargo before insert or update of perfil_id on usuarios
  for each row execute function proteger_cargo();

-- a transação está dentro de uma das funções do fluxo de aprovação?
create function em_fluxo() returns boolean
language sql stable set search_path = public as $$
  select coalesce(current_setting('atarefando.fluxo', true), '') = 'on'
$$;

-- -----------------------------------------------------------------------------
-- Etapa da aprovação no lançamento
-- -----------------------------------------------------------------------------
alter table lancamentos
  add column etapa              text check (etapa in ('lider', 'gestor', 'devolvido')),
  add column aprovado_lider_por uuid references usuarios,
  add column aprovado_lider_em  timestamptz,
  add column devolucao          text;

-- o que já está aguardando aprovação vai para o gestor
alter table lancamentos disable trigger user;
update lancamentos set etapa = 'gestor' where status = 'concluido';
alter table lancamentos enable trigger user;

alter table lancamentos
  add constraint etapa_so_em_aprovacao check ((status = 'concluido') = (etapa is not null)),
  add constraint devolvido_tem_motivo  check (etapa is distinct from 'devolvido' or length(trim(coalesce(devolucao, ''))) > 0);

-- Quem pode editar (itens, equipe, horário), concluir ou cancelar
create function pode_editar_lancamento(l lancamentos) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_eu    uuid := auth.uid();
  v_cargo text := cargo_de(auth.uid());
begin
  if l.status not in ('em_execucao', 'concluido') or not pode_ver_obra(l.obra_id) then
    return false;
  end if;
  if v_cargo = 'gestor' then
    return true;
  end if;
  -- quem lançou: até alguém acima aprovar
  if l.lancado_por = v_eu then
    return l.status = 'em_execucao' or l.aprovado_lider_por is null;
  end if;
  -- líder da obra: lançamentos dos membros, até o gestor aprovar
  if v_cargo = 'lider' and lider_da_obra(v_eu, l.obra_id) and cargo_de(l.lancado_por) = 'membro' then
    return true;
  end if;
  -- em execução: concluir e cancelar o de outras pessoas
  return l.status = 'em_execucao' and tem('andamento_outros');
end $$;

create function pode_editar_lancamento_id(p_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select pode_editar_lancamento(l) from lancamentos l where l.id = p_id), false)
$$;

-- Quem decide (aprova, devolve, recusa) o lançamento na etapa em que ele está
create function pode_decidir_lancamento(l lancamentos) returns boolean
language sql stable security definer set search_path = public as $$
  select l.status = 'concluido' and pode_ver_obra(l.obra_id) and (
           sou_gestor()
        or (l.etapa = 'lider' and l.lancado_por <> auth.uid()
            and lider_da_obra(auth.uid(), l.obra_id) and cargo_de(l.lancado_por) = 'membro'))
$$;

-- quem pode mexer nos itens e na equipe de um lançamento
create or replace function pode_alterar_lancamento(l lancamentos) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not pode_ver_obra(l.obra_id) then
    raise exception 'Você não tem acesso a esta obra.';
  end if;
  if l.status = 'fechado' then
    raise exception 'Lançamento % já está fechado na competência.', l.id;
  end if;
  if em_fluxo() then
    return;   -- o próprio lançamento atualizando itens e equipe (cancelar, aprovar, mudar horário)
  end if;
  if not pode_editar_lancamento(l) then
    raise exception 'Você não pode mais alterar o lançamento % (%).%', l.id,
      case when l.status = 'concluido' and l.aprovado_lider_por is not null then 'já aprovado pelo líder'
           when l.status = 'concluido' then 'em aprovação'
           else l.status::text end,
      case when l.status = 'concluido' then ' Envie uma sugestão de correção.' else '' end;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Gatilho do lançamento
-- -----------------------------------------------------------------------------
create or replace function validar_lancamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_fluxo  boolean := em_fluxo();
  v_comp   competencias;
  v_rotulo text;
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

  -- Aprovação, recusa e etapa: só pelas funções do fluxo
  if not v_fluxo then
    if tg_op = 'INSERT' then
      if new.status not in ('em_execucao', 'concluido') then
        raise exception 'Lançamento novo entra em execução ou concluído.';
      end if;
      new.aprovado_lider_por := null; new.aprovado_lider_em := null; new.devolucao := null;
    else
      if new.status in ('aprovado', 'recusado') and new.status <> old.status then
        raise exception 'Aprovar, devolver e recusar só pelos botões da tela Aprovação.';
      end if;
      new.etapa := old.etapa;
      new.aprovado_lider_por := old.aprovado_lider_por; new.aprovado_lider_em := old.aprovado_lider_em;
      new.devolucao := old.devolucao;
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
    if not v_fluxo and not pode_editar_lancamento(old) then
      raise exception 'Você não pode alterar o lançamento % (%).', old.id,
        case when old.status = 'concluido' and old.aprovado_lider_por is not null then 'já aprovado pelo líder'
             when old.status = 'concluido' then 'em aprovação; só quem lançou, o líder da obra ou o gestor'
             when old.status = 'em_execucao' then 'só quem lançou, o líder da obra ou quem cuida do andamento de outros'
             else old.status::text end;
    end if;
  end if;

  -- Nada no futuro (tolerância de 15 min para relógios desacertados)
  if new.inicio > now() + interval '15 minutes' or new.termino > now() + interval '15 minutes' then
    raise exception 'Início e término não podem estar no futuro.';
  end if;

  -- Etapa: ao concluir, entra na escada; fora da aprovação, não tem etapa
  if new.status = 'concluido' and (tg_op = 'INSERT' or old.status = 'em_execucao') then
    new.concluido_em := now();
    new.etapa := etapa_inicial(new.obra_id, new.lancado_por);
    new.aprovado_lider_por := null; new.aprovado_lider_em := null; new.devolucao := null;
  end if;
  if new.status <> 'concluido' then
    new.etapa := null;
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

-- Itens e equipe acompanham o lançamento: é o sistema mexendo, não a pessoa
create or replace function sincronizar_colaboradores() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_ativo boolean := new.status not in ('cancelado', 'recusado');
  v_antes text := coalesce(current_setting('atarefando.fluxo', true), '');
begin
  perform set_config('atarefando.fluxo', 'on', true);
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
  perform set_config('atarefando.fluxo', v_antes, true);
  return new;
end $$;

-- Item: só a quantidade muda de regra ("aprovar" virou cargo gestor)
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
  if not sou_gestor() then
    -- quantidade é sempre 1 para quem não é gestor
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

-- -----------------------------------------------------------------------------
-- Editar em aprovação: quem pode editar (não só quem aprova). Devolvido + editado = reenviado.
-- -----------------------------------------------------------------------------
create or replace function editar_lancamento(p_id bigint, p jsonb) returns void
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
  if l.status <> 'concluido' then
    raise exception 'Só lançamentos concluídos (em aprovação) podem ser editados. Este está %.', l.status;
  end if;
  if not pode_editar_lancamento(l) then
    raise exception 'Você não pode mais editar o lançamento %: envie uma sugestão de correção.', p_id;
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

  -- devolvido e corrigido: volta para a escada
  if l.etapa = 'devolvido' then
    perform reenviar_lancamento(p_id);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Fluxo: aprovar, devolver, recusar e reenviar
-- -----------------------------------------------------------------------------
-- Aprova vários de uma vez. Líder: etapa 'lider' → 'gestor'. Gestor: aprovação final.
create function aprovar_lancamentos(p_ids bigint[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  l    lancamentos;
  v_id bigint;
  v_n  int := 0;
begin
  perform set_config('atarefando.fluxo', 'on', true);
  foreach v_id in array coalesce(p_ids, '{}') loop
    select * into l from lancamentos where id = v_id for update;
    if not found or not pode_ver_obra(l.obra_id) then
      raise exception 'Lançamento % não encontrado.', v_id;
    end if;
    if l.status <> 'concluido' or l.etapa not in ('lider', 'gestor') then
      raise exception 'Só lançamentos concluídos (em aprovação) podem ser aprovados. O % está %.', v_id,
        case when l.etapa = 'devolvido' then 'devolvido para correção' else l.status::text end;
    end if;
    if not pode_decidir_lancamento(l) then
      raise exception 'Você não pode aprovar o lançamento % (%).', v_id,
        case when l.etapa = 'gestor' then 'aguarda o gestor' else 'aguarda o líder da obra' end;
    end if;
    if sou_gestor() then
      update lancamentos set status = 'aprovado' where id = v_id;
    else
      update lancamentos set etapa = 'gestor', aprovado_lider_por = auth.uid(), aprovado_lider_em = now() where id = v_id;
    end if;
    v_n := v_n + 1;
  end loop;
  perform set_config('atarefando.fluxo', '', true);
  return v_n;
end $$;

create function devolver_lancamento(p_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  l lancamentos;
begin
  select * into l from lancamentos where id = p_id for update;
  if not found or not pode_ver_obra(l.obra_id) then
    raise exception 'Lançamento % não encontrado.', p_id;
  end if;
  if l.status <> 'concluido' or l.etapa = 'devolvido' then
    raise exception 'Só lançamentos em aprovação podem ser devolvidos.';
  end if;
  if not pode_decidir_lancamento(l) then
    raise exception 'Você não pode devolver o lançamento %.', p_id;
  end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then
    raise exception 'Diga o que precisa ser corrigido.';
  end if;
  perform set_config('atarefando.fluxo', 'on', true);
  update lancamentos set etapa = 'devolvido', devolucao = trim(p_motivo),
                         aprovado_lider_por = null, aprovado_lider_em = null
   where id = p_id;
  perform set_config('atarefando.fluxo', '', true);
end $$;

create function recusar_lancamento(p_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  l lancamentos;
begin
  select * into l from lancamentos where id = p_id for update;
  if not found or not pode_ver_obra(l.obra_id) then
    raise exception 'Lançamento % não encontrado.', p_id;
  end if;
  if l.status <> 'concluido' then
    raise exception 'Só lançamentos concluídos podem ser recusados.';
  end if;
  if not pode_decidir_lancamento(l) then
    raise exception 'Você não pode recusar o lançamento %.', p_id;
  end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then
    raise exception 'Informe o motivo da recusa.';
  end if;
  perform set_config('atarefando.fluxo', 'on', true);
  update lancamentos set status = 'recusado', justificativa = trim(p_motivo) where id = p_id;
  perform set_config('atarefando.fluxo', '', true);
end $$;

-- Devolvido → sobe a escada de novo (quem pode editar reenvia)
create function reenviar_lancamento(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  l lancamentos;
  v_antes text := coalesce(current_setting('atarefando.fluxo', true), '');
begin
  select * into l from lancamentos where id = p_id for update;
  if not found or l.status <> 'concluido' or l.etapa is distinct from 'devolvido' then
    raise exception 'Só lançamentos devolvidos podem ser reenviados.';
  end if;
  if not pode_editar_lancamento(l) then
    raise exception 'Você não pode reenviar o lançamento %.', p_id;
  end if;
  perform set_config('atarefando.fluxo', 'on', true);
  update lancamentos set etapa = etapa_inicial(l.obra_id, l.lancado_por), devolucao = null,
                         aprovado_lider_por = null, aprovado_lider_em = null
   where id = p_id;
  perform set_config('atarefando.fluxo', v_antes, true);
end $$;

-- -----------------------------------------------------------------------------
-- Sugestões de ajuste
-- -----------------------------------------------------------------------------
create table sugestoes (
  id            bigserial primary key,
  tipo          text not null check (tipo in ('lancamento', 'base')),
  obra_id       int not null references obras on delete cascade,
  lancamento_id bigint references lancamentos on delete cascade,
  assunto       text,                -- base: Tarefas e preços, Locais, Valor por função, Outro
  texto         text,                -- comentário de quem sugere
  proposta      jsonb,               -- lançamento: o mesmo formato do editar_lancamento()
  resumo        text[],              -- lançamento: as mudanças em palavras ("Torre A · 501: 50% → 70%")
  anexo         text,                -- caminho no bucket "feedback": <usuario>/<arquivo>
  status        text not null default 'pendente' check (status in ('pendente', 'aceita', 'recusada')),
  resposta      text,
  criado_por    uuid not null default auth.uid() references usuarios,
  criado_em     timestamptz not null default now(),
  decidido_por  uuid references usuarios,
  decidido_em   timestamptz,
  constraint lancamento_tem_proposta check (tipo <> 'lancamento' or (lancamento_id is not null and proposta is not null)),
  constraint base_tem_texto          check (tipo <> 'base' or length(trim(coalesce(texto, ''))) > 0)
);
create index on sugestoes (status, obra_id);
create index on sugestoes (lancamento_id);
create trigger hist after insert or update or delete on sugestoes for each row execute function registrar_historico();

create function pode_decidir_sugestao(s sugestoes) returns boolean
language sql stable security definer set search_path = public as $$
  select s.status = 'pendente' and (
           sou_gestor()
        or (s.tipo = 'lancamento' and pode_editar_lancamento_id(s.lancamento_id)))
$$;

alter table sugestoes enable row level security;
create policy ler on sugestoes for select to authenticated
  using (criado_por = auth.uid() or (select sou_gestor())
         or (tipo = 'lancamento' and pode_editar_lancamento_id(lancamento_id)));
grant select on sugestoes to authenticated;

-- Correção de lançamento: para quem não pode mais editar
create function sugerir_correcao(p_id bigint, p jsonb, p_resumo text[], p_texto text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  l    lancamentos;
  v_id bigint;
begin
  select * into l from lancamentos where id = p_id;
  if not found or not pode_ver_lancamento(l.id, l.obra_id) or not eh_usuario() then
    raise exception 'Lançamento % não encontrado.', p_id;
  end if;
  if l.status <> 'concluido' then
    raise exception 'Só dá para sugerir correção em lançamento que está em aprovação.';
  end if;
  if pode_editar_lancamento(l) then
    raise exception 'Você ainda pode editar este lançamento: edite direto.';
  end if;
  if coalesce(cardinality(p_resumo), 0) = 0 then
    raise exception 'A sugestão não muda nada no lançamento.';
  end if;
  insert into sugestoes (tipo, obra_id, lancamento_id, proposta, resumo, texto)
  values ('lancamento', l.obra_id, p_id, p, p_resumo, nullif(trim(p_texto), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Ajuste na base da obra (preço, tarefa, local, valor por função…)
create function sugerir_ajuste(p_obra int, p_assunto text, p_texto text, p_anexo text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if not eh_usuario() or not pode_ver_obra(p_obra) then
    raise exception 'Você não tem acesso a esta obra.';
  end if;
  if length(trim(coalesce(p_texto, ''))) = 0 then
    raise exception 'Descreva o ajuste.';
  end if;
  if p_anexo is not null and split_part(p_anexo, '/', 1) <> auth.uid()::text then
    raise exception 'Anexo inválido.';
  end if;
  insert into sugestoes (tipo, obra_id, assunto, texto, anexo)
  values ('base', p_obra, nullif(trim(p_assunto), ''), trim(p_texto), p_anexo)
  returning id into v_id;
  return v_id;
end $$;

-- Aceitar (correção de lançamento: aplica a proposta) ou recusar
create function decidir_sugestao(p_id bigint, p_aceitar boolean, p_resposta text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  s sugestoes;
begin
  select * into s from sugestoes where id = p_id for update;
  if not found then
    raise exception 'Sugestão % não encontrada.', p_id;
  end if;
  if s.status <> 'pendente' then
    raise exception 'Esta sugestão já foi decidida.';
  end if;
  if not pode_decidir_sugestao(s) then
    raise exception 'Você não pode decidir esta sugestão.%',
      case when s.tipo = 'base' then ' Ajustes na base da obra são decididos pelo gestor.' else '' end;
  end if;
  if not p_aceitar and length(trim(coalesce(p_resposta, ''))) = 0 then
    raise exception 'Diga por que a sugestão foi recusada.';
  end if;
  if p_aceitar and s.tipo = 'lancamento' then
    perform editar_lancamento(s.lancamento_id, s.proposta);
  end if;
  update sugestoes set status = case when p_aceitar then 'aceita' else 'recusada' end,
                       resposta = nullif(trim(p_resposta), ''), decidido_por = auth.uid(), decidido_em = now()
   where id = p_id;
end $$;

create view sugestoes_detalhe with (security_invoker = true) as
select s.*,
       o.nome  as obra_nome,
       o.sigla as obra_sigla,
       u.nome  as criado_por_nome,
       d.nome  as decidido_por_nome,
       pode_decidir_sugestao(s) as pode_decidir
from sugestoes s
left join obras o    on o.id = s.obra_id
left join usuarios u on u.id = s.criado_por
left join usuarios d on d.id = s.decidido_por;
grant select on sugestoes_detalhe to authenticated;

-- -----------------------------------------------------------------------------
-- Detalhe do lançamento com a etapa, quem aprovou e o que a pessoa pode fazer
-- -----------------------------------------------------------------------------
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
       l.horas_fora,
       l.etapa,
       l.devolucao,
       l.aprovado_lider_por,
       l.aprovado_lider_em,
       ul.nome as aprovado_lider_nome,
       ua.nome as aprovado_por_nome,
       cargo_de(l.lancado_por) as lancado_por_cargo,
       pode_editar_lancamento(l) as pode_editar,
       pode_decidir_lancamento(l) as pode_decidir,
       (select count(*)::int from sugestoes s where s.lancamento_id = l.id and s.status = 'pendente') as sugestoes_pendentes
from lancamentos l
left join obras o     on o.id = l.obra_id
left join usuarios u  on u.id = l.lancado_por
left join usuarios ul on ul.id = l.aprovado_lider_por
left join usuarios ua on ua.id = l.aprovado_por;

-- -----------------------------------------------------------------------------
-- Registro de alterações de um lançamento (para quem vê o lançamento)
-- -----------------------------------------------------------------------------
create index historico_por_lancamento on historico (tabela, ((coalesce(depois, antes) ->> 'lancamento_id')))
  where tabela in ('lancamento_itens', 'lancamento_colaboradores');

create function alteracoes_lancamento(p_id bigint)
returns table (id bigint, em timestamptz, usuario text, tabela text, acao text, antes jsonb, depois jsonb,
               tarefa_nome text, local_nome text, colaborador_nome text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_ocultar text[] := case when tem('ver_valores') then '{}'::text[] else array['valor', 'valor_total', 'valor_unitario'] end;
begin
  if not exists (select 1 from lancamentos l where l.id = p_id and pode_ver_lancamento(l.id, l.obra_id)) then
    raise exception 'Lançamento % não encontrado.', p_id;
  end if;
  return query
  select h.id, h.em, u.nome, h.tabela, h.acao, h.antes - v_ocultar, h.depois - v_ocultar,
         t.descricao, lc.caminho, co.nome
    from historico h
    left join usuarios u          on u.id = h.usuario
    left join tarefas_obra t      on h.tabela = 'lancamento_itens' and t.id = (coalesce(h.depois, h.antes) ->> 'tarefa_id')::int
    left join locais_completos lc on h.tabela = 'lancamento_itens' and lc.id = (coalesce(h.depois, h.antes) ->> 'local_id')::int
    left join colaboradores co    on h.tabela = 'lancamento_colaboradores' and co.id = (coalesce(h.depois, h.antes) ->> 'colaborador_id')::int
   where (h.tabela = 'lancamentos' and h.registro_id = p_id::text)
      or (h.tabela in ('lancamento_itens', 'lancamento_colaboradores')
          and (coalesce(h.depois, h.antes) ->> 'lancamento_id') = p_id::text)
   order by h.id;
end $$;

-- -----------------------------------------------------------------------------
-- RLS: "aprovar" virou cargo gestor
-- -----------------------------------------------------------------------------
drop policy remover on lancamento_colaboradores;
drop policy remover on lancamento_itens;
create policy remover on lancamento_colaboradores for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_editar_lancamento(l)));
create policy remover on lancamento_itens for delete to authenticated
  using (exists (select 1 from lancamentos l where l.id = lancamento_id and l.status = 'em_execucao' and pode_editar_lancamento(l)));

drop policy ler      on alertas_colaborador;
drop policy escrever on alertas_colaborador;
create policy ler      on alertas_colaborador for select to authenticated
  using ((select sou_gestor()) or colaborador_id in (select colaboradores_visiveis()));
create policy escrever on alertas_colaborador for all to authenticated using ((select sou_gestor())) with check ((select sou_gestor()));

grant usage, select on all sequences in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- =============================================================================
-- Atarefando — funções editáveis, centro de custo do colaborador e edição de acesso dos usuários
-- =============================================================================

-- Centro de custo e cargo como vieram do LG
alter table colaboradores add column centro_custo text;
alter table colaboradores add column cargo_lg text;

-- -----------------------------------------------------------------------------
-- Funções: quantos usos cada uma tem (para avisar antes de editar e impedir a exclusão)
-- -----------------------------------------------------------------------------
create view funcoes_uso with (security_invoker = true) as
select f.*,
       (select count(*) from colaboradores c where c.funcao_id = f.id)::int       as colaboradores,
       (select count(*) from obra_funcao_valor v where v.funcao_id = f.id)::int   as valores_obra
from funcoes f;

-- Substitui uma função por outra em todo lugar e apaga a antiga
create function substituir_funcao(p_de smallint, p_para smallint) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not eh_gestor() then
    raise exception 'Só o gestor altera funções.';
  end if;
  if p_de = p_para then
    raise exception 'Escolha uma função diferente.';
  end if;
  if not exists (select 1 from funcoes where id = p_para) then
    raise exception 'Função de destino não existe.';
  end if;

  update colaboradores set funcao_id = p_para where funcao_id = p_de;

  -- valor por obra: se a obra já tem valor para a função de destino na mesma data, fica o de destino
  delete from obra_funcao_valor a
   using obra_funcao_valor b
   where a.funcao_id = p_de and b.funcao_id = p_para
     and a.obra_id = b.obra_id and a.vigente_desde = b.vigente_desde;
  update obra_funcao_valor set funcao_id = p_para where funcao_id = p_de;

  delete from funcoes where id = p_de;
end $$;

-- -----------------------------------------------------------------------------
-- Gestor altera usuário (login) e PIN de qualquer usuário.
-- O login é um e-mail interno <login>@atarefando.app no Auth do Supabase.
-- -----------------------------------------------------------------------------
create function gestor_alterar_acesso(p_usuario uuid, p_login text default null, p_pin text default null)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_login text := lower(trim(p_login));
  v_email text;
begin
  if not eh_gestor() then
    raise exception 'Só o gestor altera o acesso de outros usuários.';
  end if;
  if not exists (select 1 from usuarios where id = p_usuario) then
    raise exception 'Usuário não encontrado.';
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

revoke execute on function gestor_alterar_acesso(uuid, text, text) from public, anon;
grant  execute on function gestor_alterar_acesso(uuid, text, text) to authenticated;
revoke execute on function substituir_funcao(smallint, smallint) from public, anon;
grant  execute on function substituir_funcao(smallint, smallint) to authenticated;
grant select on funcoes_uso to authenticated;

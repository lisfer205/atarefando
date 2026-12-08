-- =============================================================================
-- Feedback: o Gestor pode editar (tipo e texto) e excluir. Quem só responde
-- continua mudando apenas situação e resposta.
-- =============================================================================

create or replace function preparar_feedback() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.usuario_id := auth.uid();
    new.status := 'novo';
    new.resposta := null; new.respondido_por := null; new.respondido_em := null;
    new.criado_em := now();
  else
    new.usuario_id := old.usuario_id; new.tela := old.tela; new.versao := old.versao;
    new.dispositivo := old.dispositivo; new.anexo := old.anexo; new.criado_em := old.criado_em;
    if not eh_gestor() then
      new.tipo := old.tipo; new.texto := old.texto;   -- só o Gestor edita o que foi escrito
    end if;
    if new.status is distinct from old.status or new.resposta is distinct from old.resposta then
      new.respondido_por := auth.uid();
      new.respondido_em := now();
    end if;
  end if;
  return new;
end $$;

create policy excluir on feedbacks for delete to authenticated using ((select eh_gestor()));

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    return;   -- banco de teste, sem Storage
  end if;
  execute $p$
    create policy "feedback: gestor exclui anexo" on storage.objects for delete to authenticated
    using (bucket_id = 'feedback' and public.eh_gestor())
  $p$;
end $$;

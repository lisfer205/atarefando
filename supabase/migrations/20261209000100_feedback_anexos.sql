-- =============================================================================
-- Atarefando — C9: anexos (print ou foto) do feedback no Storage do Supabase
--   pasta = id de quem enviou; vê quem enviou e quem responde os feedbacks
--   (fica separada para não travar a migração principal se o Storage recusar algo)
-- =============================================================================
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    return;   -- banco de teste, sem Storage
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('feedback', 'feedback', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

  execute $p$
    create policy "feedback: enviar na própria pasta" on storage.objects for insert to authenticated
    with check (bucket_id = 'feedback' and (storage.foldername(name))[1] = auth.uid()::text and public.eh_usuario())
  $p$;
  execute $p$
    create policy "feedback: ver o próprio ou quem responde" on storage.objects for select to authenticated
    using (bucket_id = 'feedback' and ((storage.foldername(name))[1] = auth.uid()::text or public.tem('tela_feedbacks')))
  $p$;
end $$;

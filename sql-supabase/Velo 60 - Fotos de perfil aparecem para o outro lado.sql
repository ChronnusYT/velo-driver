-- Velo 60 - Fotos de perfil aparecem para a outra ponta da corrida (19/12/2026)
--
-- Problema: a foto aprovada do motorista não carregava para o passageiro
-- (e a do passageiro para o motorista). O app mostrava só as iniciais.
-- Causa provável: a regra de leitura do armazenamento (avatars_select, Velo 37)
-- confere "existe um perfil com essa foto" consultando public.profiles com
-- as permissões de quem está vendo. Como cada usuário só enxerga o próprio
-- perfil, essa conferência dá falso para a foto dos outros e o link da
-- foto é negado.
-- Correção: a conferência passa para uma função segura (security definer)
-- que só responde sim/não se o arquivo é uma foto JÁ APROVADA.
-- Fotos pendentes ou recusadas continuam visíveis só para o dono e o admin.
--
-- Pode rodar mais de uma vez. Não apaga nenhuma foto nem dado.

-- ==================================================================
-- Query 1: diagnóstico (só leitura) — quantas fotos aprovadas/pendentes
-- ==================================================================
-- select photo_status, count(*) from public.profiles group by 1 order by 1;

-- ==================================================================
-- Query 2: função que diz se o arquivo é uma foto aprovada
-- ==================================================================
create or replace function public.is_approved_avatar(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles pr
     where pr.photo_path = p_name
       and pr.photo_status = 'approved'
  );
$$;

revoke execute on function public.is_approved_avatar(text) from public, anon;
grant execute on function public.is_approved_avatar(text) to authenticated;

-- ==================================================================
-- Query 3: regra de leitura das fotos usando a função
-- ==================================================================
do $do$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists avatars_select on storage.objects';
  -- vê: as próprias fotos, o admin vê todas, e qualquer usuário logado vê fotos já aprovadas
  execute $p$create policy avatars_select on storage.objects for select to authenticated
    using (bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
      or (select public.is_approved_avatar(name))))$p$;
end
$do$;

-- ==================================================================
-- Query 4 (conferência, só leitura): a regra nova deve citar is_approved_avatar
-- ==================================================================
-- select policyname, qual from pg_policies
--  where schemaname = 'storage' and tablename = 'objects' and policyname = 'avatars_select';

-- Discothèque : à coller dans Supabase → SQL Editor → New query, puis « Run ».
-- AVANT de lancer : remplacez les deux adresses e-mail ci-dessous (ligne 7).

-- 1. Les personnes autorisées
create table if not exists public.members (email text primary key);
insert into public.members (email) values
  ('fdehez@yahoo.fr'), ('tybaltdehez@gmail.com')
on conflict do nothing;
alter table public.members enable row level security;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

drop policy if exists "chacun voit sa ligne" on public.members;
create policy "chacun voit sa ligne" on public.members
  for select to authenticated using (lower(email) = lower(auth.jwt() ->> 'email'));

-- 2. Les disques
create table if not exists public.albums (
  id text primary key,
  artist text not null,
  title text not null,
  year int,
  genre text,
  label text,
  barcode text,
  tracks jsonb not null default '[]'::jsonb,
  notes text,
  cover_url text,
  photo_url text,
  tracks_checked boolean,
  to_identify boolean not null default false,
  added_at timestamptz not null default now(),
  added_by text
);
alter table public.albums enable row level security;

drop policy if exists "membres : tout" on public.albums;
create policy "membres : tout" on public.albums
  for all to authenticated using (public.is_member()) with check (public.is_member());

grant select on public.members to authenticated;
grant select, insert, update, delete on public.albums to authenticated;
grant execute on function public.is_member() to authenticated;

-- synchronisation en direct entre les appareils
do $$ begin
  alter publication supabase_realtime add table public.albums;
exception when duplicate_object then null; end $$;

-- 3. Les photos de pochettes (lecture publique, écriture réservée aux membres)
insert into storage.buckets (id, name, public) values ('covers', 'covers', true)
on conflict (id) do nothing;

drop policy if exists "membres : ajout photos" on storage.objects;
create policy "membres : ajout photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'covers' and public.is_member());
drop policy if exists "membres : modif photos" on storage.objects;
create policy "membres : modif photos" on storage.objects
  for update to authenticated using (bucket_id = 'covers' and public.is_member());
drop policy if exists "membres : suppr photos" on storage.objects;
create policy "membres : suppr photos" on storage.objects
  for delete to authenticated using (bucket_id = 'covers' and public.is_member());

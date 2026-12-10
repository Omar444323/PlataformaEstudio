-- Base: las tablas que usa la app y que no estaban en ningún otro .sql del repo.
-- Ejecútalo PRIMERO en Supabase → SQL Editor, antes de apuntes.sql y transporte.sql.
-- Todo es idempotente: en la base de datos actual no cambia nada que ya exista.
--
-- Reconstruido a partir del código (columnas que lee y escribe la app). Si la tabla real
-- tiene alguna columna más, "create table if not exists" la deja como está.

-- 1. Quién puede entrar. Lo consulta es_usuario_permitido() y las Edge Functions.
create table if not exists public.usuarios_permitidos (
  email text primary key
);

alter table public.usuarios_permitidos enable row level security;
-- Sin políticas: solo la lee la función security definer y el service_role.

-- Rellena con los dos correos (cámbialos por los reales):
-- insert into public.usuarios_permitidos (email) values
--   ('correo1@gmail.com'), ('correo2@gmail.com')
-- on conflict do nothing;

create or replace function public.es_usuario_permitido()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.usuarios_permitidos
    where lower(email) = lower(auth.jwt() ->> 'email')
  );
$$;

-- 2. Notas compartidas entre los dos (components/Notas.jsx).
create table if not exists public.notas (
  id          uuid primary key default gen_random_uuid(),
  titulo      text not null default 'Sin título',
  contenido   text not null default '',
  autor       text not null default (auth.jwt() ->> 'email'),
  creada_en   timestamptz not null default now(),
  editada_en  timestamptz not null default now()
);

alter table public.notas enable row level security;

drop policy if exists "notas: compartidas" on public.notas;
create policy "notas: compartidas" on public.notas
  for all to authenticated
  using (public.es_usuario_permitido())
  with check (public.es_usuario_permitido());

-- 3. Suscripciones push de cada dispositivo (components/Avisos.jsx y Transporte.jsx).
--    La app hace upsert por endpoint; la Edge Function transporte-avisos las lee con service_role.
create table if not exists public.push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  correo     text not null default (auth.jwt() ->> 'email'),
  creado_en  timestamptz not null default now()
);

alter table public.push_subs enable row level security;

drop policy if exists "push_subs: propias" on public.push_subs;
create policy "push_subs: propias" on public.push_subs
  for all to authenticated
  using (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email')
  with check (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email');

-- 4. Registro del sincronizador de Blackboard (pestaña Sincronización, app/api/estado).
--    Lo escribe el sincronizador con service_role y lo lee la API con service_role.
create table if not exists public.sync_log (
  id          bigint generated always as identity primary key,
  ran_at      timestamptz not null default now(),
  ok          boolean not null,
  feed_count  int,
  created     int,
  updated     int,
  deleted     int,
  error       text
);

alter table public.sync_log enable row level security;
-- Sin políticas: nadie la lee con la clave anónima.

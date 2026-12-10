-- Base: las tablas que usa la app y que no estaban en ningún otro .sql del repo.
-- Ejecútalo PRIMERO en Supabase → SQL Editor, antes de apuntes.sql y transporte.sql.
--
-- Copiado de la base de datos real (columnas, claves y políticas, comprobado el 2026-12-10).
-- Es idempotente: en la base actual vuelve a crear las mismas políticas con el mismo nombre
-- y no toca los datos.

-- 1. Quién puede entrar. Lo consulta es_usuario_permitido() y las Edge Functions.
create table if not exists public.usuarios_permitidos (
  email text primary key
);

alter table public.usuarios_permitidos enable row level security;
-- Sin políticas: solo la leen la función security definer y el service_role.

-- En una instalación nueva, añade los dos correos:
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

drop policy if exists "permitidos_leen_notas" on public.notas;
drop policy if exists "permitidos_crean_notas" on public.notas;
drop policy if exists "permitidos_editan_notas" on public.notas;
drop policy if exists "permitidos_borran_notas" on public.notas;

create policy "permitidos_leen_notas" on public.notas
  for select to authenticated using (public.es_usuario_permitido());
create policy "permitidos_crean_notas" on public.notas
  for insert to authenticated with check (public.es_usuario_permitido());
create policy "permitidos_editan_notas" on public.notas
  for update to authenticated
  using (public.es_usuario_permitido()) with check (public.es_usuario_permitido());
create policy "permitidos_borran_notas" on public.notas
  for delete to authenticated using (public.es_usuario_permitido());

-- 3. Suscripciones push de cada dispositivo (components/Avisos.jsx y Transporte.jsx).
--    La app hace upsert por endpoint; las Edge Functions las leen con service_role.
create table if not exists public.push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  correo     text not null default (auth.jwt() ->> 'email'),
  creada_en  timestamptz not null default now()
);

alter table public.push_subs enable row level security;

drop policy if exists "permitidos_gestionan_sus_subs" on public.push_subs;
create policy "permitidos_gestionan_sus_subs" on public.push_subs
  for all to authenticated
  using (public.es_usuario_permitido())
  with check (public.es_usuario_permitido());

-- 4. Avisos de entregas: qué se ha avisado ya (para no repetir) y el historial de envíos.
--    avisos_enviados la escribe la función avisos con service_role. avisos_historial no la
--    escribe ninguna función desplegada ahora mismo (se conserva por los datos que tenga).
create table if not exists public.avisos_enviados (
  uid         text primary key,
  enviado_en  timestamptz not null default now()
);

alter table public.avisos_enviados enable row level security;
-- Sin políticas: solo service_role.

create table if not exists public.avisos_historial (
  id             uuid primary key default gen_random_uuid(),
  titulo         text not null,
  cuerpo         text not null,
  entregas       int not null default 0,
  destinatarios  int not null default 0,
  fallos         text,
  enviado_en     timestamptz not null default now()
);

alter table public.avisos_historial enable row level security;

drop policy if exists "permitidos_leen_historial" on public.avisos_historial;
create policy "permitidos_leen_historial" on public.avisos_historial
  for select to authenticated using (public.es_usuario_permitido());

-- 5. Registro del sincronizador de Blackboard (pestaña Sincronización, app/api/estado).
--    Lo escribe el sincronizador y lo lee la API, los dos con service_role.
create table if not exists public.sync_log (
  id          bigint generated always as identity primary key,
  ran_at      timestamptz not null default now(),
  ok          boolean not null,
  feed_count  int not null default 0,
  created     int not null default 0,
  updated     int not null default 0,
  deleted     int not null default 0,
  error       text
);

alter table public.sync_log enable row level security;
-- Sin políticas: nadie la lee con la clave anónima.

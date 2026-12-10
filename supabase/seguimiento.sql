-- Seguimiento personal: entregas marcadas como hechas y faltas de asistencia.
-- Se puede volver a ejecutar sin romper nada. Necesita base.sql (es_usuario_permitido).

-- ---------- Entregas hechas ----------
-- Una fila por entrega (uid del .ics de Blackboard) y persona que la ha marcado.
-- Los dos ven las marcas de los dos; cada uno solo crea o borra las suyas.
-- La función avisos la lee para no avisar a nadie de lo que ya entregó.
create table if not exists public.entregas_hechas (
  uid       text not null,
  correo    text not null default (auth.jwt() ->> 'email'),
  hecha_en  timestamptz not null default now(),
  primary key (uid, correo)
);

alter table public.entregas_hechas enable row level security;

drop policy if exists "entregas_hechas: leer" on public.entregas_hechas;
create policy "entregas_hechas: leer" on public.entregas_hechas
  for select to authenticated using (public.es_usuario_permitido());

drop policy if exists "entregas_hechas: marcar" on public.entregas_hechas;
create policy "entregas_hechas: marcar" on public.entregas_hechas
  for insert to authenticated
  with check (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email');

drop policy if exists "entregas_hechas: desmarcar" on public.entregas_hechas;
create policy "entregas_hechas: desmarcar" on public.entregas_hechas
  for delete to authenticated
  using (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email');

-- ---------- Faltas ----------
-- Cada uno ve y apunta solo las suyas.
create table if not exists public.faltas (
  id           uuid primary key default gen_random_uuid(),
  correo       text not null default (auth.jwt() ->> 'email'),
  modulo       text not null,             -- código del módulo: MP08, MP11…
  fecha        date not null default current_date,
  horas        numeric(4, 2) not null default 1 check (horas > 0 and horas <= 12),
  justificada  boolean not null default false,
  creada_en    timestamptz not null default now()
);

create index if not exists faltas_correo_modulo on public.faltas (correo, modulo);

alter table public.faltas enable row level security;

drop policy if exists "faltas: propias" on public.faltas;
create policy "faltas: propias" on public.faltas
  for all to authenticated
  using (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email')
  with check (public.es_usuario_permitido() and correo = auth.jwt() ->> 'email');

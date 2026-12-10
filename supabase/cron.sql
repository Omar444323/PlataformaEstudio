-- Tareas programadas de Blackboard (pg_cron + pg_net).
-- Horarios copiados de cron.job de la base de datos real (2026-12-10).
-- Usa los secretos del Vault 'project_url' y 'cron_secret', igual que transporte-avisos.sql.
-- cron.schedule con un nombre que ya existe lo sustituye, así que se puede volver a ejecutar.

-- Cada 6 horas: copia Blackboard al calendario de Google "Clase · Sync" y deja registro en sync_log.
select cron.schedule(
  'sync-blackboard',
  '0 */6 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/sync-blackboard',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- A las 6 y a las 7 (UTC): avisa de las entregas de las próximas 48 horas.
select cron.schedule(
  'avisos-entregas',
  '0 6,7 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/avisos',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- Domingos a las 18:00 UTC (19:00 en invierno y 20:00 en verano en Madrid): resumen de la semana.
-- Llama a la misma función avisos con ?modo=semana. Quita lo que cada uno ya marcó como hecho.
select cron.schedule(
  'resumen-semanal',
  '0 18 * * 0',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/avisos?modo=semana',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

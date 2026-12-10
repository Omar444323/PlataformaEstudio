// Edge Function: avisos
// Lee el .ics de Blackboard, busca entregas próximas y manda una notificación push.
//
// Solo lee el feed. Solo escribe en push_subs (borra suscripciones caducadas) y en
// avisos_enviados. No toca sync_log, ni el calendario de Google, ni sync-blackboard.
//
// Prueba sin redesplegar:  POST /functions/v1/avisos?horas=500
// deno-lint-ignore-file no-explicit-any
import ICAL from "npm:ical.js@1.5.0";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const VENTANA_POR_DEFECTO = 48;

function env(k: string): string {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Falta el secreto ${k}`);
  return v;
}

function parseFeed(text: string): any[] {
  const comp = new ICAL.Component(ICAL.parse(text));
  for (const tz of comp.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);
  return comp.getAllSubcomponents("vevent").map((v: any) => new ICAL.Event(v));
}

function formatoFecha(d: Date): string {
  return new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Madrid",
  }).format(d);
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) {
    return new Response("No autorizado", { status: 401 });
  }

  const horas = Math.min(
    2000,
    Math.max(1, Number(new URL(req.url).searchParams.get("horas")) || VENTANA_POR_DEFECTO)
  );

  const supa = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));

  try {
    // 1) Entregas dentro de la ventana
    const res = await fetch(env("ICS_URL"));
    if (!res.ok) throw new Error(`Blackboard respondió ${res.status}`);
    const eventos = parseFeed(await res.text());

    const ahora = Date.now();
    const limite = ahora + horas * 3600 * 1000;

    const proximas = eventos
      .filter((ev) => {
        const t = ev.startDate?.toJSDate?.()?.getTime();
        return typeof t === "number" && t >= ahora && t <= limite;
      })
      .sort((a, b) => a.startDate.toJSDate().getTime() - b.startDate.toJSDate().getTime());

    if (proximas.length === 0) {
      return Response.json({ ok: true, enviados: 0, horas, motivo: "nada en la ventana" });
    }

    // 2) Descartar las avisadas en las últimas 20 h
    const uids = proximas.map((e) => e.uid).filter(Boolean);
    const { data: yaAvisadas } = await supa
      .from("avisos_enviados")
      .select("uid, enviado_en")
      .in("uid", uids);

    const recientes = new Set(
      (yaAvisadas ?? [])
        .filter((a) => Date.now() - new Date(a.enviado_en).getTime() < 20 * 3600 * 1000)
        .map((a) => a.uid)
    );

    const nuevas = proximas.filter((e) => e.uid && !recientes.has(e.uid));
    if (nuevas.length === 0) {
      return Response.json({ ok: true, enviados: 0, horas, motivo: "ya avisadas" });
    }

    // 3) Suscripciones. Si no hay, no se marca nada como avisado.
    const { data: subs } = await supa.from("push_subs").select("endpoint, p256dh, auth");
    if (!subs || subs.length === 0) {
      return Response.json({
        ok: true,
        enviados: 0,
        horas,
        entregas: nuevas.length,
        motivo: "no hay dispositivos suscritos",
      });
    }

    // 4) Mensaje
    const primera = nuevas[0];
    const titulo = nuevas.length === 1 ? "1 entrega cerca" : `${nuevas.length} entregas cerca`;
    const cuerpo =
      `${primera.summary || "Entrega"} · ${formatoFecha(primera.startDate.toJSDate())}` +
      (nuevas.length > 1 ? ` (y ${nuevas.length - 1} más)` : "");

    webpush.setVapidDetails(
      `mailto:${env("VAPID_CONTACTO")}`,
      env("VAPID_PUBLIC_KEY"),
      env("VAPID_PRIVATE_KEY")
    );

    // 5) Enviar
    let enviados = 0;
    const fallos: string[] = [];

    for (const s of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ titulo, cuerpo, tag: "entregas", url: "/" })
        );
        enviados++;
      } catch (e: any) {
        // 404 y 410: la suscripción ya no existe en el navegador, se borra
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await supa.from("push_subs").delete().eq("endpoint", s.endpoint);
          fallos.push("suscripción caducada, borrada");
        } else {
          fallos.push(e?.message || String(e));
        }
      }
    }

    // 6) Marcar como avisadas solo si alguien las recibió
    if (enviados > 0) {
      await supa
        .from("avisos_enviados")
        .upsert(nuevas.map((e) => ({ uid: e.uid, enviado_en: new Date().toISOString() })));
    }

    return Response.json({
      ok: true,
      enviados,
      horas,
      entregas: nuevas.length,
      ...(fallos.length ? { fallos } : {}),
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return Response.json({ ok: false, error, horas }, { status: 500 });
  }
});

// Edge Function: avisos
// Lee el .ics de Blackboard, busca entregas próximas y manda una notificación push.
//
// Solo lee el feed. Solo escribe en push_subs (borra suscripciones caducadas) y en
// avisos_enviados. No toca sync_log, ni el calendario de Google, ni sync-blackboard.
// A cada persona le quita las entregas que ha marcado como hechas (tabla entregas_hechas).
//
// Dos modos:
//   (por defecto)   entregas de las próximas 48 h que no se hayan avisado en las últimas 20 h.
//   ?modo=semana    resumen de los próximos 7 días, cada domingo. No marca nada como avisado.
//
// Prueba sin redesplegar:  POST /functions/v1/avisos?horas=500
// deno-lint-ignore-file no-explicit-any
import ICAL from "npm:ical.js@1.5.0";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const VENTANA_DIARIA = 48;
const VENTANA_SEMANA = 7 * 24;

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

function formatoCorto(d: Date): string {
  return new Intl.DateTimeFormat("es-ES", {
    weekday: "short",
    day: "numeric",
    timeZone: "Europe/Madrid",
  }).format(d);
}

// Texto de la notificación para la lista de entregas de una persona.
function mensaje(lista: any[], semana: boolean): { titulo: string; cuerpo: string } {
  if (semana) {
    if (lista.length === 0) {
      return { titulo: "Tu semana", cuerpo: "Sin entregas pendientes en los próximos 7 días." };
    }
    const primeras = lista
      .slice(0, 3)
      .map((e) => `${e.summary || "Entrega"} (${formatoCorto(e.startDate.toJSDate())})`)
      .join(", ");
    const resto = lista.length > 3 ? ` y ${lista.length - 3} más` : "";
    return {
      titulo: `Tu semana: ${lista.length} ${lista.length === 1 ? "entrega" : "entregas"}`,
      cuerpo: primeras + resto,
    };
  }
  const primera = lista[0];
  return {
    titulo: lista.length === 1 ? "1 entrega cerca" : `${lista.length} entregas cerca`,
    cuerpo:
      `${primera.summary || "Entrega"} · ${formatoFecha(primera.startDate.toJSDate())}` +
      (lista.length > 1 ? ` (y ${lista.length - 1} más)` : ""),
  };
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) {
    return new Response("No autorizado", { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const semana = params.get("modo") === "semana";
  const horas = Math.min(
    2000,
    Math.max(1, Number(params.get("horas")) || (semana ? VENTANA_SEMANA : VENTANA_DIARIA))
  );
  const modo = semana ? "semana" : "diario";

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

    if (proximas.length === 0 && !semana) {
      return Response.json({ ok: true, modo, enviados: 0, horas, motivo: "nada en la ventana" });
    }

    // 2) Diario: descartar las avisadas en las últimas 20 h. El resumen semanal las incluye todas.
    const uids = proximas.map((e) => e.uid).filter(Boolean);
    let candidatas = proximas.filter((e) => e.uid);
    if (!semana) {
      const { data: yaAvisadas } = await supa
        .from("avisos_enviados")
        .select("uid, enviado_en")
        .in("uid", uids);

      const recientes = new Set(
        (yaAvisadas ?? [])
          .filter((a) => Date.now() - new Date(a.enviado_en).getTime() < 20 * 3600 * 1000)
          .map((a) => a.uid)
      );
      candidatas = candidatas.filter((e) => !recientes.has(e.uid));
      if (candidatas.length === 0) {
        return Response.json({ ok: true, modo, enviados: 0, horas, motivo: "ya avisadas" });
      }
    }

    // 3) Suscripciones. Si no hay, no se marca nada como avisado.
    const { data: subs } = await supa.from("push_subs").select("endpoint, p256dh, auth, correo");
    if (!subs || subs.length === 0) {
      return Response.json({
        ok: true,
        modo,
        enviados: 0,
        horas,
        entregas: candidatas.length,
        motivo: "no hay dispositivos suscritos",
      });
    }

    // 4) Lo que cada persona ya ha entregado. Si la tabla aún no existe, no se quita nada.
    const hechasPor = new Map<string, Set<string>>();
    if (uids.length) {
      const { data: hechas } = await supa
        .from("entregas_hechas")
        .select("uid, correo")
        .in("uid", uids);
      for (const h of hechas ?? []) {
        const c = String(h.correo).toLowerCase();
        if (!hechasPor.has(c)) hechasPor.set(c, new Set());
        hechasPor.get(c)!.add(h.uid);
      }
    }

    webpush.setVapidDetails(
      `mailto:${env("VAPID_CONTACTO")}`,
      env("VAPID_PUBLIC_KEY"),
      env("VAPID_PRIVATE_KEY")
    );

    // 5) Enviar a cada dispositivo solo lo que su dueño tiene pendiente
    let enviados = 0;
    let sinPendientes = 0;
    const avisadas = new Set<string>();
    const fallos: string[] = [];

    for (const s of subs) {
      const suyas = hechasPor.get(String(s.correo).toLowerCase());
      const lista = candidatas.filter((e) => !suyas?.has(e.uid));
      if (lista.length === 0 && !semana) {
        sinPendientes++;
        continue;
      }
      const { titulo, cuerpo } = mensaje(lista, semana);
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ titulo, cuerpo, tag: semana ? "semana" : "entregas", url: "/#sync" })
        );
        enviados++;
        for (const e of lista) avisadas.add(e.uid);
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

    // 6) Diario: marcar como avisadas solo las que alguien recibió
    if (!semana && avisadas.size > 0) {
      const cuando = new Date().toISOString();
      await supa
        .from("avisos_enviados")
        .upsert([...avisadas].map((uid) => ({ uid, enviado_en: cuando })));
    }

    return Response.json({
      ok: true,
      modo,
      enviados,
      horas,
      entregas: candidatas.length,
      ...(sinPendientes ? { sinPendientes } : {}),
      ...(fallos.length ? { fallos } : {}),
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return Response.json({ ok: false, error, horas }, { status: 500 });
  }
});

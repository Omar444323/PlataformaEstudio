// Edge Function: sync-blackboard
// Copia el calendario de Blackboard (.ics) al calendario de Google "Clase · Sync".
// Espejo exacto por UID: crea, actualiza y borra. Aborta sin tocar nada si el feed parece roto.
// deno-lint-ignore-file no-explicit-any
import ICAL from "npm:ical.js@1.5.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const CAL_API = "https://www.googleapis.com/calendar/v3";
const MIN_RATIO = 0.5; // si el feed trae menos de la mitad de eventos que la última vez, se aborta

function env(k: string): string {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Falta el secreto ${k}`);
  return v;
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function getAccessToken(): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      refresh_token: env("GOOGLE_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`Token de Google: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function gfetch(token: string, url: string, method = "GET", body?: unknown): Promise<any> {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Google Calendar ${method} ${res.status}: ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

function parseFeed(text: string): any[] {
  const comp = new ICAL.Component(ICAL.parse(text));
  for (const tz of comp.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);
  return comp.getAllSubcomponents("vevent").map((v: any) => new ICAL.Event(v));
}

function toGoogleTime(t: any) {
  return t.isDate ? { date: t.toString() } : { dateTime: t.toJSDate().toISOString() };
}

function buildBody(ev: any) {
  const start = ev.startDate;
  let end = ev.endDate ?? start;
  if (start.isDate && end.compare(start) <= 0) {
    end = start.clone();
    end.adjust(1, 0, 0, 0); // Google exige que un evento de día completo acabe al día siguiente
  }
  return {
    summary: ev.summary || "(sin título)",
    description: (ev.description || "").slice(0, 8000),
    location: ev.location || undefined,
    start: toGoogleTime(start),
    end: toGoogleTime(end),
    transparency: "transparent", // no marca el hueco como ocupado
  };
}

async function listExisting(token: string, base: string): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  let pageToken: string | undefined;
  // Rango explícito: sin timeMin/timeMax la API no devuelve todo el histórico
  const timeMin = new Date(Date.now() - 400 * 864e5).toISOString();
  const timeMax = new Date(Date.now() + 730 * 864e5).toISOString();
  do {
    const u = new URL(base);
    u.searchParams.set("showDeleted", "true");
    u.searchParams.set("singleEvents", "true");
    u.searchParams.set("timeMin", timeMin);
    u.searchParams.set("timeMax", timeMax);
    u.searchParams.set("maxResults", "2500");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const r = await gfetch(token, u.toString());
    for (const e of r.items ?? []) map.set(e.id, e);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return map;
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) {
    return new Response("No autorizado", { status: 401 });
  }

  const supa = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const log = { feed_count: 0, created: 0, updated: 0, deleted: 0 };

  try {
    // 1) Descargar y validar el feed
    const icsRes = await fetch(env("ICS_URL"));
    if (!icsRes.ok) throw new Error(`Blackboard respondió ${icsRes.status}`);
    const text = await icsRes.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("El feed no es un calendario válido");
    const events = parseFeed(text);
    log.feed_count = events.length;

    // 2) Salvaguarda contra borrados masivos
    if (events.length === 0) throw new Error("Feed vacío: no se toca nada");
    const { data: last } = await supa
      .from("sync_log").select("feed_count").eq("ok", true)
      .order("ran_at", { ascending: false }).limit(1).maybeSingle();
    if (last && last.feed_count > 5 && events.length < last.feed_count * MIN_RATIO) {
      throw new Error(`Feed sospechoso: ${events.length} eventos frente a ${last.feed_count} la última vez`);
    }

    // 3) Espejo por UID (en lotes paralelos para no agotar el tiempo de ejecución)
    const token = await getAccessToken();
    const base = `${CAL_API}/calendars/${encodeURIComponent(env("CALENDAR_ID"))}/events`;
    const existing = await listExisting(token, base);
    console.log(`Eventos ya presentes en el calendario: ${existing.size}`);

    const seen = new Set<string>();
    const tasks: (() => Promise<void>)[] = [];

    for (const ev of events) {
      if (!ev.uid) continue;
      const id = await sha256Hex(ev.uid);
      if (seen.has(id)) continue;
      seen.add(id);

      const body: any = buildBody(ev);
      const hash = await sha256Hex(JSON.stringify(body));
      body.extendedProperties = { private: { bbUid: ev.uid, hash } };

      const cur = existing.get(id);
      if (!cur) {
        tasks.push(async () => {
          await gfetch(token, base, "POST", { id, ...body });
          log.created++;
        });
      } else if (cur.status === "cancelled" || cur.extendedProperties?.private?.hash !== hash) {
        tasks.push(async () => {
          await gfetch(token, `${base}/${id}`, "PUT", { ...body, status: "confirmed" });
          log.updated++;
        });
      }
    }

    // 4) Borrar lo que ya no está en Blackboard
    for (const [id, cur] of existing) {
      if (!seen.has(id) && cur.status !== "cancelled") {
        tasks.push(async () => {
          await gfetch(token, `${base}/${id}`, "DELETE");
          log.deleted++;
        });
      }
    }

    console.log(`Operaciones a realizar: ${tasks.length}`);
    const LOTE = 15;
    for (let i = 0; i < tasks.length; i += LOTE) {
      await Promise.all(tasks.slice(i, i + LOTE).map((t) => t()));
    }

    await supa.from("sync_log").insert({ ok: true, ...log });
    return Response.json({ ok: true, ...log });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await supa.from("sync_log").insert({ ok: false, error, ...log });
    return Response.json({ ok: false, error }, { status: 500 });
  }
});

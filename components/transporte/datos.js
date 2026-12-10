import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";

const URL_FUNCION = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/transporte`;
const CADA = 60_000;

export const sinTildes = (s) =>
  (s || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[-_.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function token() {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("Sin sesión");
  return t;
}

export async function llamar(params = "") {
  const res = await fetch(`${URL_FUNCION}${params}`, {
    headers: {
      Authorization: `Bearer ${await token()}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(json.error || "No se pudo cargar");
  return json;
}

// Recarga el horario de Cercanías para las estaciones configuradas (tarda unos segundos).
export async function cargarHorario() {
  const res = await fetch("/api/cercanias-carga", {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) throw new Error(json.error || "No se pudo cargar el horario");
  return json;
}

export const horaDe = (iso) =>
  new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
    new Date(iso)
  );

/* ---------- Datos con refresco cada 60 s, solo con la pantalla visible ---------- */

export function useTransporte() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const ultima = useRef(0);

  const recargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      setDatos(await llamar());
      ultima.current = Date.now();
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    let reloj = null;
    const parar = () => {
      if (reloj) clearInterval(reloj);
      reloj = null;
    };
    const arrancar = () => {
      parar();
      if (document.visibilityState !== "visible") return;
      if (Date.now() - ultima.current >= CADA) recargar();
      reloj = setInterval(recargar, CADA);
    };
    arrancar();
    // En el iPhone, al bloquear o cambiar de app la página pasa a oculta: se para el reloj.
    document.addEventListener("visibilitychange", arrancar);
    return () => {
      parar();
      document.removeEventListener("visibilitychange", arrancar);
    };
  }, [recargar]);

  return { datos, error, cargando, recargar };
}

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";

/* ---------- Avisos a 5 minutos (notificación push) ---------- */

const CLAVE_PUBLICA = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const MINUTOS_AVISO = 5;

function base64ABytes(base64) {
  const relleno = "=".repeat((4 - (base64.length % 4)) % 4);
  const normal = (base64 + relleno).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from([...atob(normal)].map((c) => c.charCodeAt(0)));
}

// Igual que en Avisos: este dispositivo queda suscrito en push_subs.
async function asegurarPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    throw new Error(
      esIOS
        ? "En iPhone y iPad, añade la app a la pantalla de inicio desde Safari para recibir avisos."
        : "Este navegador no admite notificaciones."
    );
  }
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") throw new Error("Sin permiso de notificaciones. Cámbialo en los ajustes.");
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ABytes(CLAVE_PUBLICA) }));
  const json = sub.toJSON();
  const { error } = await supabase
    .from("push_subs")
    .upsert({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
  if (error) throw new Error(error.message);
}

export function useAvisosTransporte() {
  const [pendientes, setPendientes] = useState([]);
  const [error, setError] = useState("");

  const leer = useCallback(async () => {
    const { data } = await supabase
      .from("transporte_avisos")
      .select("id, tipo, parada, linea, viaje, sale")
      .is("enviado_en", null);
    setPendientes(data || []);
  }, []);

  useEffect(() => {
    leer();
  }, [leer]);

  const avisar = async (aviso) => {
    setError("");
    try {
      await asegurarPush();
      const { error } = await supabase.from("transporte_avisos").insert({ ...aviso, minutos: MINUTOS_AVISO });
      if (error) throw new Error(error.message);
      await leer();
    } catch (e) {
      setError(e.message);
    }
  };

  const cancelar = async (id) => {
    await supabase.from("transporte_avisos").delete().eq("id", id);
    await leer();
  };

  return { pendientes, error, avisar, cancelar };
}

export function BotonAviso({ pendiente, alAvisar, alCancelar }) {
  return pendiente ? (
    <button className="tr-avisar activo" onClick={() => alCancelar(pendiente.id)} title="Quitar el aviso">
      Te aviso
    </button>
  ) : (
    <button className="tr-avisar" onClick={alAvisar} title={`Notificarme ${MINUTOS_AVISO} minutos antes`}>
      Avísame
    </button>
  );
}

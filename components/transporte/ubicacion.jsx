import { useEffect, useState } from "react";

/* ---------- Ubicación: solo lo que tienes a menos de 300 m ---------- */

const RADIO = 300;
const CLAVE_UBICACION = "transporteUbicacion";

function metros(a, b) {
  const r = (g) => (g * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// Dónde se coge cada cosa: la parada del bus o la estación de origen del trayecto.
function puntoDe(e) {
  if (e._tipo === "emt") return e.coords?.lat ? { ...e.coords, nombre: e.nombreParada || `parada ${e.parada}` } : null;
  return e.origen?.lat ? { lat: e.origen.lat, lon: e.origen.lon, nombre: e.origen.nombre } : null;
}

// La posición se pide solo si la activaste, y solo se sigue con la app visible. No sale del aparato.
export function useUbicacion() {
  const [activa, setActiva] = useState(false);
  const [pos, setPos] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      setActiva(localStorage.getItem(CLAVE_UBICACION) === "1");
    } catch {}
  }, []);

  useEffect(() => {
    if (!activa || !("geolocation" in navigator)) return;
    let vigilando = null;
    const parar = () => {
      if (vigilando !== null) navigator.geolocation.clearWatch(vigilando);
      vigilando = null;
    };
    const arrancar = () => {
      parar();
      if (document.visibilityState !== "visible") return;
      vigilando = navigator.geolocation.watchPosition(
        (p) => {
          setError("");
          setPos({ lat: p.coords.latitude, lon: p.coords.longitude });
        },
        (e) => setError(e.code === 1 ? "Sin permiso de ubicación" : "No se pudo obtener la ubicación"),
        { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 }
      );
    };
    arrancar();
    document.addEventListener("visibilitychange", arrancar);
    return () => {
      parar();
      document.removeEventListener("visibilitychange", arrancar);
    };
  }, [activa]);

  const cambiar = (v) => {
    try {
      localStorage.setItem(CLAVE_UBICACION, v ? "1" : "0");
    } catch {}
    setActiva(v);
    if (!v) setPos(null);
  };

  return { activa, pos, error, cambiar };
}

// Si estás a menos de RADIO de algún sitio, solo lo que se coge en el más cercano.
export function filtrarCercano(elementos, pos) {
  if (!pos) return { visibles: elementos, cerca: null };
  let mejor = null;
  for (const e of elementos) {
    const p = puntoDe(e);
    if (!p) continue;
    const d = metros(pos, p);
    if (!mejor || d < mejor.d) mejor = { d, p };
  }
  if (!mejor || mejor.d > RADIO) return { visibles: elementos, cerca: null };
  const visibles = elementos.filter((e) => {
    const p = puntoDe(e);
    return p && metros(mejor.p, p) < 25;
  });
  return { visibles, cerca: { nombre: mejor.p.nombre, metros: Math.round(mejor.d) } };
}

export function BarraUbicacion({ ubi, cerca, verTodo, setVerTodo }) {
  if (!ubi.activa) {
    return (
      <p className="tr-ubicacion">
        <button className="boton-texto" onClick={() => ubi.cambiar(true)}>
          Mostrar solo lo que tengo cerca
        </button>
      </p>
    );
  }
  return (
    <p className="tr-ubicacion aviso">
      {ubi.error
        ? ubi.error
        : !ubi.pos
          ? "Buscando tu ubicación…"
          : cerca
            ? verTodo
              ? `Estás cerca de ${cerca.nombre}. `
              : `Cerca de ${cerca.nombre} (${cerca.metros} m). `
            : `No hay ninguna parada a menos de ${RADIO} m. `}
      {cerca && (
        <button className="boton-texto" onClick={() => setVerTodo(!verTodo)}>
          {verTodo ? "Solo lo cercano" : "Ver todo"}
        </button>
      )}{" "}
      <button className="boton-texto" onClick={() => ubi.cambiar(false)}>
        Desactivar ubicación
      </button>
    </p>
  );
}

// Copia de seguridad en el propio dispositivo: si cierras la pestaña o se apaga el
// ordenador antes de que llegue a Supabase, se recupera la próxima vez que abras el documento.
const claveRespaldo = (id) => `apuntesPendiente:${id}`;

export function leerRespaldo(id) {
  try {
    return JSON.parse(localStorage.getItem(claveRespaldo(id)) || "null");
  } catch {
    return null;
  }
}

export function escribirRespaldo(id, mapa) {
  try {
    if (mapa.size) localStorage.setItem(claveRespaldo(id), JSON.stringify(Object.fromEntries(mapa)));
    else localStorage.removeItem(claveRespaldo(id));
  } catch {}
}

// Última página leída en este aparato: respaldo inmediato por si Supabase no responde
const clavePosicion = (id) => `apuntesPagina:${id}`;

export function leerPosicionLocal(id) {
  try {
    const p = JSON.parse(localStorage.getItem(clavePosicion(id)) || "null");
    return p && p.pagina >= 1 ? p : null;
  } catch {
    return null;
  }
}

export function escribirPosicionLocal(id, pagina) {
  try {
    const previa = leerPosicionLocal(id);
    if (previa?.pagina === pagina) return; // no se pisa la hora si no ha cambiado de página
    localStorage.setItem(clavePosicion(id), JSON.stringify({ pagina, t: Date.now() }));
  } catch {}
}

import { MODULOS } from "../../lib/horario";

export const MAX_MB = 50;
export const SIN_CARPETA = "__sin";
export const nombreCorto = (codigo) => MODULOS[codigo]?.corto || MODULOS[codigo]?.nombre || "Sin carpeta";
// El lienzo de un tema se llama «Lienzo · <título del PDF>» y vive en su misma carpeta
export const PREFIJO_LIENZO = "Lienzo · ";
export const lienzoDe = (docs, d) =>
  docs.find((x) => x.es_lienzo && x.asignatura === d.asignatura && x.titulo === PREFIJO_LIENZO + d.titulo);
export const apuntesDe = (docs, l) =>
  docs.find((x) => !x.es_lienzo && x.asignatura === l.asignatura && PREFIJO_LIENZO + x.titulo === l.titulo);

export function idEnUrl() {
  const partes = window.location.hash.slice(1).split("/");
  return partes[0] === "apuntes" ? partes[1] || null : null;
}

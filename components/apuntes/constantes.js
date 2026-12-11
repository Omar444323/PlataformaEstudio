// Todas las coordenadas se guardan relativas al ANCHO de la página (0–1),
// así el mismo trazo encaja igual en el iPad, en el portátil y con cualquier zoom.

export const A4 = { w: 595, h: 842 };
export const COLORES_BOLI = ["#14203a", "#1f4fd8", "#c62828", "#1f7a4d"];
export const COLORES_SUBRAYADOR = ["#ffe066", "#8ef0a0", "#ffa8d0", "#8fd3ff"];
export const GROSORES = { fino: 0.0022, medio: 0.0036, grueso: 0.0058 };
export const GROSOR_SUBRAYADOR = 0.022;
export const RADIO_BORRADOR = 0.014;
export const MAX_PIXELES = 12_000_000; // tope por lienzo para que el iPad no se quede sin memoria

export const redondear = (n) => Math.round(n * 10000) / 10000;

export const VACIO = { trazos: [], textos: [] };

// Desplazamiento con el dedo (lo mueve el código, porque .visor-hojas tiene touch-action: none)
// con inercia al soltar, como el scroll nativo de iOS: se mide la velocidad de los últimos
// 100 ms y se sigue con requestAnimationFrame frenando poco a poco.
const FRENADO = 0.998; // por milisegundo, el mismo ritmo que el scroll "normal" de iOS
const VELOCIDAD_MINIMA = 0.02; // px/ms: por debajo se para

export function crearDesplazador(obtenerContenedor) {
  let muestras = [];
  let raf = 0;

  const parar = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  return {
    parar,
    empezar(x, y) {
      parar();
      muestras = [{ x, y, t: performance.now() }];
    },
    mover(x, y) {
      const t = performance.now();
      muestras.push({ x, y, t });
      while (muestras.length > 2 && t - muestras[0].t > 100) muestras.shift();
    },
    soltar() {
      const el = obtenerContenedor();
      const ahora = performance.now();
      const recientes = muestras.filter((m) => ahora - m.t <= 100);
      muestras = [];
      if (!el || recientes.length < 2) return; // se había quedado quieto antes de levantar el dedo
      try {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      } catch {}
      const a = recientes[0];
      const b = recientes[recientes.length - 1];
      const dt = b.t - a.t;
      if (dt <= 0) return;
      // el contenido va con el dedo: el scroll va al revés
      let vx = -(b.x - a.x) / dt;
      let vy = -(b.y - a.y) / dt;
      if (Math.hypot(vx, vy) < VELOCIDAD_MINIMA * 5) return;
      let x = el.scrollLeft;
      let y = el.scrollTop;
      let previo = ahora;
      const paso = (t) => {
        const d = Math.min(t - previo, 32);
        previo = t;
        const maxX = el.scrollWidth - el.clientWidth;
        const maxY = el.scrollHeight - el.clientHeight;
        x += vx * d;
        y += vy * d;
        // al llegar al borde del documento se para ese eje
        if (x <= 0 || x >= maxX) {
          x = Math.min(Math.max(x, 0), Math.max(maxX, 0));
          vx = 0;
        }
        if (y <= 0 || y >= maxY) {
          y = Math.min(Math.max(y, 0), Math.max(maxY, 0));
          vy = 0;
        }
        el.scrollLeft = x;
        el.scrollTop = y;
        const f = Math.pow(FRENADO, d);
        vx *= f;
        vy *= f;
        raf = Math.hypot(vx, vy) < VELOCIDAD_MINIMA ? 0 : requestAnimationFrame(paso);
      };
      raf = requestAnimationFrame(paso);
    },
  };
}

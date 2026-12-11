"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { RADIO_BORRADOR, MAX_PIXELES, redondear } from "./constantes";

// Memorizada: el indicador de guardado, el directo y el resto de estado del visor no la
// vuelven a renderizar; solo lo hace si cambian sus datos, el ancho o el pincel.
const Hoja = memo(function Hoja({
  numero,
  tamano,
  ancho,
  pdf,
  cuaderno,
  datos,
  pincel,
  aplicar,
  contenedor,
  alVerLapiz,
  remoto,
  enviarVivo,
  abortadores,
  desplazador,
}) {
  const alto = Math.round((ancho * tamano.h) / tamano.w);
  const refHoja = useRef(null);
  const refFondo = useRef(null);
  const refSub = useRef(null);
  const refTinta = useRef(null);
  const refVivo = useRef(null);
  const refRemoto = useRef(null);
  const [visible, setVisible] = useState(false);
  const [enfocarTexto, setEnfocarTexto] = useState(null);
  const gesto = useRef(null);
  const datosRef = useRef(datos);
  datosRef.current = datos;

  const escala = useMemo(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxDpr = Math.sqrt(MAX_PIXELES / Math.max(1, ancho * alto));
    return Math.max(1, Math.min(dpr, maxDpr));
  }, [ancho, alto]);

  // Solo se pintan las páginas cercanas a la pantalla
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), {
      root: contenedor.current,
      rootMargin: "120% 0px",
    });
    io.observe(refHoja.current);
    return () => io.disconnect();
  }, [contenedor]);

  // Fondo: la página del PDF
  useEffect(() => {
    const lienzo = refFondo.current;
    if (!lienzo || cuaderno) return;
    if (!visible || !pdf) {
      lienzo.width = 0;
      lienzo.height = 0;
      return;
    }
    let tarea = null;
    let cancelado = false;
    pdf.getPage(numero).then((pagina) => {
      if (cancelado) return;
      const viewport = pagina.getViewport({ scale: (ancho * escala) / tamano.w });
      lienzo.width = Math.floor(viewport.width);
      lienzo.height = Math.floor(viewport.height);
      tarea = pagina.render({ canvasContext: lienzo.getContext("2d"), viewport });
      tarea.promise.catch(() => {});
    });
    return () => {
      cancelado = true;
      tarea?.cancel();
    };
  }, [visible, pdf, numero, ancho, escala, tamano.w, cuaderno]);

  // Trazos guardados
  useEffect(() => {
    const sub = refSub.current;
    const tinta = refTinta.current;
    const vivo = refVivo.current;
    if (!sub || !tinta) return;
    const w = visible ? Math.floor(ancho * escala) : 0;
    const h = visible ? Math.floor(alto * escala) : 0;
    for (const c of [sub, tinta, vivo, refRemoto.current]) {
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
    }
    if (!visible) return;
    const cs = sub.getContext("2d");
    const ct = tinta.getContext("2d");
    cs.clearRect(0, 0, w, h);
    ct.clearRect(0, 0, w, h);
    for (const t of datos.trazos) pintarTrazo(t.h === "sub" ? cs : ct, t, w);
  }, [datos.trazos, visible, ancho, alto, escala]);

  // Trazo que se está escribiendo ahora mismo en el otro dispositivo
  useEffect(() => {
    const c = refRemoto.current;
    if (!c || !visible) return;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (remoto) pintarTrazo(ctx, remoto, c.width);
  }, [remoto, visible, ancho, escala]);

  // Si empieza un pellizco con el segundo dedo, el trazo del primero se descarta
  useEffect(() => {
    const abortar = () => {
      const g = gesto.current;
      gesto.current = null;
      if (g?.tipo === "dibujar") {
        const vivo = refVivo.current;
        vivo?.getContext("2d").clearRect(0, 0, vivo.width, vivo.height);
        enviarVivo(numero, null);
      }
    };
    const set = abortadores.current;
    set.add(abortar);
    return () => set.delete(abortar);
  }, [abortadores, enviarVivo, numero]);

  const posicion = (e) => {
    const r = refVivo.current.getBoundingClientRect();
    return [redondear((e.clientX - r.left) / r.width), redondear((e.clientY - r.top) / r.width)];
  };

  const empezar = (e) => {
    if (e.pointerType === "pen") alVerLapiz();
    const desplazar =
      pincel.herramienta === "mano" || (e.pointerType === "touch" && pincel.soloLapiz);
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (desplazar) {
      const el = contenedor.current;
      gesto.current = { tipo: "mover", x: e.clientX, y: e.clientY, sx: el.scrollLeft, sy: el.scrollTop };
      // con el ratón no hay inercia (en el escritorio el arrastre tampoco la tiene)
      if (e.pointerType !== "mouse") desplazador.empezar(e.clientX, e.clientY);
      return;
    }

    const p = posicion(e);
    if (pincel.herramienta === "texto") {
      e.preventDefault();
      const nuevo = { id: crypto.randomUUID(), x: p[0], y: p[1], t: "", c: pincel.color, s: 0.02 };
      setEnfocarTexto(nuevo.id);
      const d = datosRef.current;
      aplicar(numero, { ...d, textos: [...d.textos, nuevo] }, d);
      return;
    }
    if (pincel.herramienta === "borrador") {
      gesto.current = { tipo: "borrar", antes: datosRef.current, trazos: datosRef.current.trazos };
      borrarEn(p);
      return;
    }
    gesto.current = {
      tipo: "dibujar",
      trazo: {
        h: pincel.herramienta === "subrayador" ? "sub" : "boli",
        c: pincel.color,
        w: pincel.ancho,
        p: [p[0], p[1]],
      },
    };
    pintarVivo();
  };

  const mover = (e) => {
    const g = gesto.current;
    if (!g) return;
    if (g.tipo === "mover") {
      const el = contenedor.current;
      el.scrollLeft = g.sx - (e.clientX - g.x);
      el.scrollTop = g.sy - (e.clientY - g.y);
      if (e.pointerType !== "mouse") desplazador.mover(e.clientX, e.clientY);
      return;
    }
    const agrupados = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const eventos = agrupados.length ? agrupados : [e];
    if (g.tipo === "borrar") {
      eventos.forEach((ev) => borrarEn(posicion(ev)));
      return;
    }
    const pts = g.trazo.p;
    for (const ev of eventos) {
      const [x, y] = posicion(ev);
      const dx = x - pts[pts.length - 2];
      const dy = y - pts[pts.length - 1];
      if (dx * dx + dy * dy < 0.0012 * 0.0012) continue;
      pts.push(x, y);
    }
    pintarVivo();
  };

  const terminar = (e) => {
    const g = gesto.current;
    gesto.current = null;
    if (!g) return;
    if (g.tipo === "mover") {
      if (e?.type === "pointerup" && e.pointerType !== "mouse") desplazador.soltar();
    } else if (g.tipo === "dibujar") {
      const vivo = refVivo.current;
      vivo.getContext("2d").clearRect(0, 0, vivo.width, vivo.height);
      const t = g.trazo;
      if (t.p.length === 2) t.p.push(t.p[0] + 0.0005, t.p[1]); // un toque = un punto
      const d = datosRef.current;
      aplicar(numero, { ...d, trazos: [...d.trazos, t] }, d);
    } else if (g.tipo === "borrar" && g.trazos !== g.antes.trazos) {
      aplicar(numero, { ...g.antes, trazos: g.trazos }, g.antes);
    }
  };

  const borrarEn = ([x, y]) => {
    const g = gesto.current;
    const r2 = RADIO_BORRADOR * RADIO_BORRADOR;
    const quedan = g.trazos.filter((t) => {
      const margen = r2 + (t.w / 2) ** 2;
      for (let i = 0; i < t.p.length; i += 2) {
        const dx = t.p[i] - x;
        const dy = t.p[i + 1] - y;
        if (dx * dx + dy * dy <= margen) return false;
      }
      return true;
    });
    if (quedan.length !== g.trazos.length) {
      g.trazos = quedan;
      // vista previa inmediata sin tocar todavía el historial
      const w = refTinta.current.width;
      const cs = refSub.current.getContext("2d");
      const ct = refTinta.current.getContext("2d");
      cs.clearRect(0, 0, w, refSub.current.height);
      ct.clearRect(0, 0, w, refTinta.current.height);
      for (const t of quedan) pintarTrazo(t.h === "sub" ? cs : ct, t, w);
    }
  };

  const pintarVivo = () => {
    const vivo = refVivo.current;
    const ctx = vivo.getContext("2d");
    ctx.clearRect(0, 0, vivo.width, vivo.height);
    pintarTrazo(ctx, gesto.current.trazo, vivo.width);
    enviarVivo(numero, gesto.current.trazo);
  };

  const cambiarTexto = (id, cambios) => {
    const d = datosRef.current;
    const textos = cambios
      ? d.textos.map((t) => (t.id === id ? { ...t, ...cambios } : t))
      : d.textos.filter((t) => t.id !== id);
    aplicar(numero, { ...d, textos }, d);
  };

  const cursor = {
    boli: "crosshair",
    subrayador: "crosshair",
    borrador: "cell",
    texto: "text",
    mano: "grab",
  }[pincel.herramienta];

  return (
    <div
      ref={refHoja}
      className={`hoja${cuaderno ? " cuaderno" : ""}`}
      style={{ width: ancho, height: alto, "--celda": `${ancho / 32}px` }}
      data-pagina={numero}
    >
      {!cuaderno && <canvas ref={refFondo} className="capa" />}
      <canvas ref={refSub} className="capa capa-sub" />
      <canvas ref={refTinta} className="capa" />
      <canvas
        ref={refRemoto}
        className={`capa${remoto?.h === "sub" ? " capa-sub" : ""}`}
        aria-hidden="true"
      />
      <canvas
        ref={refVivo}
        className={`capa capa-vivo${pincel.herramienta === "subrayador" ? " capa-sub" : ""}`}
        style={{ cursor }}
        onPointerDown={empezar}
        onPointerMove={mover}
        onPointerUp={terminar}
        onPointerCancel={terminar}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="capa capa-textos">
        {datos.textos.map((t) => (
          <NotaTexto
            key={t.id}
            nota={t}
            ancho={ancho}
            enfocar={enfocarTexto === t.id}
            alCambiar={(c) => cambiarTexto(t.id, c)}
            alBorrar={() => cambiarTexto(t.id, null)}
          />
        ))}
      </div>
    </div>
  );
});

function NotaTexto({ nota, ancho, enfocar, alCambiar, alBorrar }) {
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current && ref.current.innerText !== nota.t) ref.current.innerText = nota.t;
  }, [nota.t]);

  useEffect(() => {
    if (enfocar) ref.current?.focus();
  }, [enfocar]);

  const alSalir = () => {
    const t = ref.current.innerText.replace(/\n+$/, "");
    if (!t.trim()) return alBorrar();
    if (t !== nota.t) alCambiar({ t });
  };

  return (
    <div
      className="nota-texto"
      style={{
        left: nota.x * ancho,
        top: nota.y * ancho - nota.s * ancho * 0.7,
        fontSize: nota.s * ancho,
        color: nota.c,
        maxWidth: (1 - nota.x) * ancho - 8,
      }}
    >
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        className="nota-editable"
        onBlur={alSalir}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label="Nota de texto"
      />
      <button
        className="nota-borrar"
        onPointerDown={(e) => e.preventDefault()}
        onClick={alBorrar}
        aria-label="Borrar nota"
      >
        ×
      </button>
    </div>
  );
}

/* ---------------- Dibujo ---------------- */

export function pintarTrazo(ctx, t, anchoPx) {
  const p = t.p;
  if (p.length < 4) return;
  ctx.save();
  ctx.lineCap = t.h === "sub" ? "butt" : "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = t.c;
  ctx.lineWidth = t.w * anchoPx;
  if (t.h === "sub") ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.moveTo(p[0] * anchoPx, p[1] * anchoPx);
  // curva suave pasando por los puntos medios
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = ((p[i] + p[i + 2]) / 2) * anchoPx;
    const my = ((p[i + 1] + p[i + 3]) / 2) * anchoPx;
    ctx.quadraticCurveTo(p[i] * anchoPx, p[i + 1] * anchoPx, mx, my);
  }
  ctx.lineTo(p[p.length - 2] * anchoPx, p[p.length - 1] * anchoPx);
  ctx.stroke();
  ctx.restore();
}

export default Hoja;

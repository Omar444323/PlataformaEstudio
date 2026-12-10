"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { abrirPdf } from "../lib/pdf";
import { A4, COLORES_BOLI, COLORES_SUBRAYADOR, GROSORES, GROSOR_SUBRAYADOR, VACIO } from "./apuntes/constantes";
import { leerRespaldo, leerPosicionLocal, escribirPosicionLocal } from "./apuntes/almacenLocal";
import { crearDesplazador } from "./apuntes/desplazador";
import { useDebounceGuardado } from "./apuntes/useDebounceGuardado";
import Hoja from "./apuntes/Hoja";
import IconoHerr from "./apuntes/IconoHerr";

export default function VisorApuntes({
  doc,
  correo,
  alCerrar,
  alActualizarDoc,
  incrustado = false, // dentro del espacio de apuntes (pestañas / pantalla partida)
  enfocado = true, // con dos visores a la vez, solo el enfocado responde al teclado
  alEnfocar,
  salto = null, // { texto, titulo, alPulsar }: salta a los apuntes o al lienzo del mismo tema
}) {
  const [pdf, setPdf] = useState(null);
  const [tamanos, setTamanos] = useState(null); // [{w,h}] en puntos
  const [error, setError] = useState("");
  const [datos, setDatos] = useState({}); // pagina → {trazos, textos}
  const [herramienta, setHerramienta] = useState("boli");
  const [colorBoli, setColorBoli] = useState(COLORES_BOLI[0]);
  const [colorSub, setColorSub] = useState(COLORES_SUBRAYADOR[0]);
  const [grosor, setGrosor] = useState("medio");
  const [zoom, setZoom] = useState(1);
  const [anchoBase, setAnchoBase] = useState(800);
  const [soloLapiz, setSoloLapiz] = useState(false);
  const [hayTactil, setHayTactil] = useState(false);
  const [paginaActual, setPaginaActual] = useState(1);
  const historial = useRef({ atras: [], adelante: [] });
  const [, forzar] = useState(0);
  const contenedor = useRef(null);
  const { estado, programar, vaciar, sustituirPendiente, hayPendientes } = useDebounceGuardado(
    doc.id,
    correo
  );
  const canal = useRef(null);
  const [enDirecto, setEnDirecto] = useState(false);
  const [remotos, setRemotos] = useState({}); // pagina → trazo que se está escribiendo en el otro dispositivo
  const zoomRef = useRef(null); // envoltorio de las hojas (se escala durante el pellizco)
  const abortadores = useRef(new Set()); // para cortar un trazo cuando empieza un pellizco
  const refDesplazador = useRef(null); // arrastre con el dedo + inercia (el mismo objeto siempre)
  if (!refDesplazador.current) refDesplazador.current = crearDesplazador(() => contenedor.current);
  const desplazador = refDesplazador.current;
  useEffect(() => () => desplazador.parar(), [desplazador]);
  const [inmersivo, setInmersivo] = useState(false);
  const ancla = useRef(null); // punto del documento que hay que mantener en pantalla al redimensionar
  const [medido, setMedido] = useState(false); // ya se conoce el ancho real del contenedor

  // Preferencias de este dispositivo
  useEffect(() => {
    try {
      setSoloLapiz(localStorage.getItem("apuntesSoloLapiz") === "1");
      const g = localStorage.getItem("apuntesGrosor");
      if (g && GROSORES[g]) setGrosor(g);
      // la pantalla completa real necesita un toque; al volver se recupera solo el modo CSS.
      // Con la pantalla partida solo lo recupera el visor enfocado.
      if (enfocado) setInmersivo(localStorage.getItem("apuntesInmersivo") === "1");
    } catch {}
    setHayTactil(navigator.maxTouchPoints > 0);
  }, []);

  const cambiarSoloLapiz = useCallback((v) => {
    setSoloLapiz(v);
    try {
      localStorage.setItem("apuntesSoloLapiz", v ? "1" : "0");
    } catch {}
  }, []);

  // Carga del archivo y de mis anotaciones
  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const { data: filas, error: e1 } = await supabase
          .from("anotaciones")
          .select("pagina, trazos, textos")
          .eq("documento_id", doc.id);
        if (e1) throw e1;
        const mapa = {};
        (filas || []).forEach(
          (f) =>
            (mapa[f.pagina] = {
              trazos: f.trazos || [],
              textos: (f.textos || []).filter((t) => t.t?.trim()),
            })
        );
        // Lo que quedó sin subir en este dispositivo manda sobre lo de la nube
        const respaldo = leerRespaldo(doc.id);
        if (respaldo) {
          Object.entries(respaldo).forEach(([pagina, d]) => {
            mapa[pagina] = d;
            programar(Number(pagina), d);
          });
        }
        if (!cancelado) setDatos(mapa);

        if (doc.tipo === "pdf") {
          const { data: blob, error: e2 } = await supabase.storage.from("apuntes").download(doc.ruta);
          if (e2) throw e2;
          const documento = await abrirPdf(await blob.arrayBuffer());
          const t = [];
          for (let i = 1; i <= documento.numPages; i++) {
            const p = await documento.getPage(i);
            const v = p.getViewport({ scale: 1 });
            t.push({ w: v.width, h: v.height });
          }
          if (!cancelado) {
            setPdf(documento);
            setTamanos(t);
          }
        } else if (!cancelado) {
          setTamanos(Array.from({ length: doc.paginas }, () => A4));
        }
      } catch (e) {
        if (!cancelado) setError(e.message || "No se pudo abrir el documento.");
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [doc.id, doc.tipo, doc.ruta, doc.paginas]);

  // Ancho disponible
  useEffect(() => {
    const el = contenedor.current;
    if (!el) return;
    const medir = () => {
      setMedido(true);
      setAnchoBase(Math.min(el.clientWidth - 32, 980));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tamanos]);

  const ancho = Math.round(anchoBase * zoom);
  const HUECO = 16;

  // Punto de la pantalla → (página, posición relativa dentro de ella), independiente del zoom
  const aDocumento = (cx, cy, anchoPx) => {
    const el = contenedor.current;
    const anchoEnvoltorio = Math.max(el.clientWidth, anchoPx + 2 * HUECO);
    const izquierda = (anchoEnvoltorio - anchoPx) / 2;
    let y = HUECO;
    for (let i = 0; i < tamanos.length; i++) {
      const alto = (anchoPx * tamanos[i].h) / tamanos[i].w;
      if (cy < y + alto + HUECO || i === tamanos.length - 1) {
        return { i, fx: (cx - izquierda) / anchoPx, fy: (cy - y) / alto };
      }
      y += alto + HUECO;
    }
    return { i: 0, fx: 0.5, fy: 0 };
  };

  const aContenido = ({ i, fx, fy }, anchoPx) => {
    const el = contenedor.current;
    const anchoEnvoltorio = Math.max(el.clientWidth, anchoPx + 2 * HUECO);
    let y = HUECO;
    for (let k = 0; k < i; k++) y += (anchoPx * tamanos[k].h) / tamanos[k].w + HUECO;
    const alto = (anchoPx * tamanos[i].h) / tamanos[i].w;
    return { x: (anchoEnvoltorio - anchoPx) / 2 + fx * anchoPx, y: y + fy * alto };
  };

  const limitar = (z) => Math.min(4, Math.max(0.5, Math.round(z * 100) / 100));

  // Cambia el zoom dejando quieto el punto que está bajo (vx, vy) en la pantalla
  const zoomAnclado = useCallback(
    (nuevo, vx, vy, anclaDoc) => {
      const el = contenedor.current;
      if (!el || !tamanos) return;
      const z = limitar(nuevo);
      const ancla =
        anclaDoc || aDocumento(el.scrollLeft + vx, el.scrollTop + vy, Math.round(anchoBase * zoom));
      setZoom(z);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const p = aContenido(ancla, Math.round(anchoBase * z));
          el.scrollLeft = p.x - vx;
          el.scrollTop = p.y - vy;
        })
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tamanos, anchoBase, zoom]
  );

  const cambiarZoom = (nuevo) => {
    const el = contenedor.current;
    if (el) zoomAnclado(nuevo, el.clientWidth / 2, el.clientHeight / 2);
  };

  // Pellizco con dos dedos (iPad) y pellizco del trackpad / Ctrl+rueda (portátil).
  // Mientras dura el gesto solo se escala la imagen; al soltar se vuelve a dibujar nítido.
  useEffect(() => {
    const el = contenedor.current;
    const env = zoomRef.current;
    if (!el || !env || !tamanos) return;

    const toques = new Map();
    const lapices = new Set(); // Pencil apoyado: mientras escribe, la palma no cuenta como pellizco
    let gesto = null; // { z0, d0, c0, ancla, origen, s, c, tipo }
    let arrastre = null; // un dedo en el hueco entre páginas
    let finRueda = null;

    const rect = () => el.getBoundingClientRect();

    const empezar = (cx, cy, d0, tipo) => {
      const r = rect();
      const vx = cx - r.left;
      const vy = cy - r.top;
      const px = el.scrollLeft + vx;
      const py = el.scrollTop + vy;
      gesto = {
        tipo,
        z0: zoom,
        d0,
        c0: { x: vx, y: vy },
        c: { x: vx, y: vy },
        s: 1,
        ancla: aDocumento(px, py, ancho),
      };
      env.style.transformOrigin = `${px - env.offsetLeft}px ${py - env.offsetTop}px`;
      env.style.willChange = "transform";
      abortadores.current.forEach((f) => f());
    };

    const pintar = () => {
      const s = limitar(gesto.z0 * gesto.s) / gesto.z0;
      const tx = gesto.c.x - gesto.c0.x;
      const ty = gesto.c.y - gesto.c0.y;
      env.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    };

    const terminar = () => {
      if (!gesto) return;
      const g = gesto;
      gesto = null;
      env.style.transform = "";
      env.style.willChange = "";
      zoomAnclado(g.z0 * g.s, g.c.x, g.c.y, g.ancla);
    };

    const distancia = () => {
      const [a, b] = [...toques.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const centro = () => {
      const [a, b] = [...toques.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };

    const abajo = (e) => {
      desplazador.parar(); // volver a tocar (dedo, lápiz o ratón) corta la inercia
      if (e.pointerType === "pen") {
        lapices.add(e.pointerId);
        return;
      }
      if (e.pointerType !== "touch" || lapices.size) return;
      toques.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (toques.size === 2) {
        e.stopPropagation();
        arrastre = null;
        const c = centro();
        empezar(c.x, c.y, distancia(), "pellizco");
      } else if (toques.size > 2 || gesto) {
        e.stopPropagation();
      } else if (!e.target.closest(".capa-vivo")) {
        // un dedo fuera de las hojas: desplazar
        arrastre = { x: e.clientX, y: e.clientY, sx: el.scrollLeft, sy: el.scrollTop };
        desplazador.empezar(e.clientX, e.clientY);
      }
    };

    const mover = (e) => {
      if (e.pointerType !== "touch" || !toques.has(e.pointerId)) return;
      toques.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesto && toques.size >= 2) {
        e.stopPropagation();
        const c = centro();
        const r = rect();
        gesto.s = distancia() / gesto.d0;
        gesto.c = { x: c.x - r.left, y: c.y - r.top };
        pintar();
      } else if (gesto) {
        e.stopPropagation();
      } else if (arrastre) {
        el.scrollLeft = arrastre.sx - (e.clientX - arrastre.x);
        el.scrollTop = arrastre.sy - (e.clientY - arrastre.y);
        desplazador.mover(e.clientX, e.clientY);
      }
    };

    const arriba = (e) => {
      lapices.delete(e.pointerId);
      if (e.pointerType !== "touch" || !toques.has(e.pointerId)) return;
      toques.delete(e.pointerId);
      if (gesto) {
        e.stopPropagation();
        if (toques.size < 2) terminar();
      }
      if (toques.size === 0) {
        // tras un pellizco arrastre ya es null: sin inercia
        if (arrastre && e.type === "pointerup") desplazador.soltar();
        arrastre = null;
      }
    };

    // Trackpad: el pellizco llega como rueda con Ctrl pulsado (también Ctrl+rueda del ratón)
    const rueda = (e) => {
      desplazador.parar();
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (!gesto) empezar(e.clientX, e.clientY, 1, "rueda");
      // trackpad: deltas pequeños y continuos; ratón: saltos grandes → se limita cada paso
      const paso = Math.max(-40, Math.min(40, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      gesto.s *= Math.exp(-paso * 0.008);
      pintar();
      clearTimeout(finRueda);
      finRueda = setTimeout(terminar, 160);
    };

    const opciones = { capture: true };
    el.addEventListener("pointerdown", abajo, opciones);
    el.addEventListener("pointermove", mover, opciones);
    el.addEventListener("pointerup", arriba, opciones);
    el.addEventListener("pointercancel", arriba, opciones);
    el.addEventListener("wheel", rueda, { passive: false });
    return () => {
      clearTimeout(finRueda);
      el.removeEventListener("pointerdown", abajo, opciones);
      el.removeEventListener("pointermove", mover, opciones);
      el.removeEventListener("pointerup", arriba, opciones);
      el.removeEventListener("pointercancel", arriba, opciones);
      el.removeEventListener("wheel", rueda);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tamanos, zoom, ancho, zoomAnclado]);

  // Canal en directo entre tus dispositivos (iPad ↔ portátil). Solo tus propias anotaciones.
  useEffect(() => {
    const ch = supabase.channel(`apuntes-${doc.id}-${correo}`, {
      config: { broadcast: { self: false } },
    });
    ch.on("broadcast", { event: "pagina" }, ({ payload }) => {
      setDatos((d) => ({ ...d, [payload.pagina]: payload.datos }));
      setRemotos((r) => ({ ...r, [payload.pagina]: null }));
      sustituirPendiente(payload.pagina, payload.datos);
    })
      .on("broadcast", { event: "vivo" }, ({ payload }) => {
        setRemotos((r) => ({ ...r, [payload.pagina]: payload.trazo }));
      })
      .subscribe((e) => setEnDirecto(e === "SUBSCRIBED"));
    canal.current = ch;
    return () => {
      canal.current = null;
      supabase.removeChannel(ch);
    };
  }, [doc.id, correo, sustituirPendiente]);

  const emitir = useCallback((event, payload) => {
    canal.current?.send({ type: "broadcast", event, payload });
  }, []);

  // Al volver a la pestaña (p. ej. tras usar el otro dispositivo) se recarga lo guardado
  useEffect(() => {
    const alVolver = async () => {
      if (document.visibilityState !== "visible" || hayPendientes()) return;
      const { data } = await supabase
        .from("anotaciones")
        .select("pagina, trazos, textos")
        .eq("documento_id", doc.id);
      if (!data || hayPendientes()) return;
      const mapa = {};
      data.forEach((f) => (mapa[f.pagina] = { trazos: f.trazos || [], textos: f.textos || [] }));
      setDatos(mapa);
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
  }, [doc.id, hayPendientes]);

  // Cambia una página: pantalla, guardado y el otro dispositivo
  const fijarPagina = useCallback(
    (pagina, datosPagina) => {
      setDatos((d) => ({ ...d, [pagina]: datosPagina }));
      programar(pagina, datosPagina);
      emitir("pagina", { pagina, datos: datosPagina });
    },
    [programar, emitir]
  );

  // Aplica un cambio en una página, lo guarda y lo apunta en el historial
  const aplicar = useCallback(
    (pagina, nuevo, anterior) => {
      fijarPagina(pagina, nuevo);
      historial.current.atras.push({ pagina, antes: anterior, despues: nuevo });
      if (historial.current.atras.length > 100) historial.current.atras.shift();
      historial.current.adelante = [];
      forzar((n) => n + 1);
    },
    [fijarPagina]
  );

  const deshacer = () => {
    const paso = historial.current.atras.pop();
    if (!paso) return;
    historial.current.adelante.push(paso);
    fijarPagina(paso.pagina, paso.antes);
    forzar((n) => n + 1);
  };

  const rehacer = () => {
    const paso = historial.current.adelante.pop();
    if (!paso) return;
    historial.current.atras.push(paso);
    fijarPagina(paso.pagina, paso.despues);
    forzar((n) => n + 1);
  };

  // Trazo en curso → otro dispositivo, como mucho 10 veces por segundo
  const ultimoVivo = useRef({ t: 0, temporizador: null });
  const enviarVivo = useCallback(
    (pagina, trazo) => {
      const u = ultimoVivo.current;
      clearTimeout(u.temporizador);
      const mandar = () => {
        u.t = Date.now();
        emitir("vivo", { pagina, trazo: trazo && { ...trazo, p: trazo.p.slice() } });
      };
      const espera = 100 - (Date.now() - u.t);
      if (!trazo || espera <= 0) mandar();
      else u.temporizador = setTimeout(mandar, espera);
    },
    [emitir]
  );

  // Atajos de teclado en el portátil
  useEffect(() => {
    const tecla = (e) => {
      if (!enfocado) return;
      if (e.key === "Escape" && inmersivo) {
        e.preventDefault();
        fijarInmersivo(false);
        return;
      }
      if (e.target.closest?.("[contenteditable], input, textarea")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? rehacer() : deshacer();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        rehacer();
      } else if (!mod) {
        const mapa = { b: "boli", s: "subrayador", e: "borrador", t: "texto", m: "mano" };
        if (mapa[e.key.toLowerCase()]) setHerramienta(mapa[e.key.toLowerCase()]);
      }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  });

  const alHacerScroll = () => {
    const el = contenedor.current;
    if (!el || !tamanos) return;
    const marca = el.scrollTop + el.clientHeight / 3;
    let y = 16;
    for (let i = 0; i < tamanos.length; i++) {
      y += (ancho * tamanos[i].h) / tamanos[i].w + 16;
      if (y > marca) {
        setPaginaActual(i + 1);
        return;
      }
    }
  };

  // ---- Última página leída: se guarda en Supabase para seguir en el otro dispositivo ----
  const [paginaLeida, setPaginaLeida] = useState(null); // null = aún no se sabe
  const posicion = useRef({ restaurada: false, guardada: null, temporizador: null });
  const paginaRef = useRef(1);
  paginaRef.current = paginaActual;

  // Se lee a la vez la copia de este aparato y la de Supabase, y manda la más reciente.
  // Si Supabase falla o tarda más de 2,5 s, se abre con la copia local (o en la página 1).
  useEffect(() => {
    let cancelado = false;
    let resuelto = false;
    const local = leerPosicionLocal(doc.id);
    const fijar = (pagina, guardada) => {
      if (cancelado || resuelto) return;
      resuelto = true;
      posicion.current.guardada = guardada;
      setPaginaLeida(pagina);
    };
    const espera = setTimeout(() => fijar(local?.pagina || 1, null), 2500);
    supabase
      .from("posicion_documento")
      .select("pagina, actualizado_en")
      .eq("correo", correo)
      .eq("documento_id", doc.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          console.error("[posicion_documento] error al leer", error.code, error.message, error);
          return fijar(local?.pagina || 1, null);
        }
        const remota = data ? { pagina: data.pagina, t: Date.parse(data.actualizado_en) || 0 } : null;
        const elegida = !remota || (local && local.t > remota.t) ? local : remota;
        // si la copia local es más nueva, guardada = null para que se suba a Supabase
        fijar(elegida?.pagina || 1, elegida === remota ? remota?.pagina ?? null : null);
      })
      .catch((e) => {
        console.error("[posicion_documento] error al leer", e?.code, e?.message, e);
        fijar(local?.pagina || 1, null);
      })
      .finally(() => clearTimeout(espera));
    return () => {
      cancelado = true;
      clearTimeout(espera);
    };
  }, [doc.id, correo]);

  useLayoutEffect(() => {
    const el = contenedor.current;
    const pos = posicion.current;
    if (pos.restaurada || paginaLeida === null || !tamanos || !medido || !el) return;
    pos.restaurada = true;
    const n = Math.min(Math.max(1, paginaLeida), tamanos.length);
    // si ya se ha movido por el documento mientras se leía la posición, no se le mueve
    if (n > 1 && el.scrollTop === 0) {
      el.scrollTop = aContenido({ i: n - 1, fx: 0, fy: 0 }, ancho).y - HUECO;
      setPaginaActual(n);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paginaLeida, tamanos, medido, ancho]);

  const guardarPosicion = useCallback(() => {
    const pos = posicion.current;
    clearTimeout(pos.temporizador);
    const pagina = paginaRef.current;
    if (!pos.restaurada || pagina === pos.guardada) return;
    pos.guardada = pagina;
    supabase
      .from("posicion_documento")
      .upsert(
        { correo, documento_id: doc.id, pagina, actualizado_en: new Date().toISOString() },
        { onConflict: "correo,documento_id" }
      )
      .then(({ error }) => {
        if (!error) return;
        console.error("[posicion_documento] error al guardar", error.code, error.message, error);
        if (pos.guardada === pagina) pos.guardada = null;
      })
      .catch((e) => {
        console.error("[posicion_documento] error al guardar", e?.code, e?.message, e);
        if (pos.guardada === pagina) pos.guardada = null;
      });
  }, [correo, doc.id]);

  // En este aparato se apunta al instante; en Supabase con debounce: no en cada scroll,
  // solo cuando lleva 1,5 s en la misma página
  useEffect(() => {
    const pos = posicion.current;
    if (!pos.restaurada) return;
    escribirPosicionLocal(doc.id, paginaActual);
    if (paginaActual === pos.guardada) return;
    clearTimeout(pos.temporizador);
    pos.temporizador = setTimeout(guardarPosicion, 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paginaActual, guardarPosicion]);

  // y al salir del documento (cerrar la pestaña, cambiar de app, desmontar el visor)
  useEffect(() => {
    const alOcultar = () => document.visibilityState === "hidden" && guardarPosicion();
    document.addEventListener("visibilitychange", alOcultar);
    window.addEventListener("pagehide", guardarPosicion);
    return () => {
      document.removeEventListener("visibilitychange", alOcultar);
      window.removeEventListener("pagehide", guardarPosicion);
      guardarPosicion();
    };
  }, [guardarPosicion]);

  // ---- Modo inmersivo ----
  // Siempre por CSS (el visor pasa a position: fixed), porque Safari del iPhone no tiene
  // requestFullscreen. Donde existe (escritorio, iPad) se pide además la pantalla completa real.
  const pantallaReal = useRef(false);
  const finAncla = useRef(null);

  const fijarInmersivo = (v) => {
    const el = contenedor.current;
    if (el && tamanos) {
      // lo que está arriba del todo en pantalla sigue ahí después de cambiar de tamaño
      ancla.current = aDocumento(el.scrollLeft + el.clientWidth / 2, el.scrollTop + 1, ancho);
      clearTimeout(finAncla.current);
      finAncla.current = setTimeout(() => (ancla.current = null), 1500);
    }
    setInmersivo(v);
    try {
      localStorage.setItem("apuntesInmersivo", v ? "1" : "0");
    } catch {}
    const raiz = document.documentElement;
    const activo = document.fullscreenElement || document.webkitFullscreenElement;
    const pedir = raiz.requestFullscreen || raiz.webkitRequestFullscreen;
    const salir = document.exitFullscreen || document.webkitExitFullscreen;
    try {
      const r = v && !activo && pedir ? pedir.call(raiz) : !v && activo && salir ? salir.call(document) : null;
      r?.catch?.(() => {});
    } catch {}
  };
  const fijarInmersivoRef = useRef(fijarInmersivo);
  fijarInmersivoRef.current = fijarInmersivo;

  // Esc del navegador o el gesto del iPad cierran la pantalla completa real: se sale también del modo
  useEffect(() => {
    const cambio = () => {
      if (document.fullscreenElement || document.webkitFullscreenElement) pantallaReal.current = true;
      else if (pantallaReal.current) {
        pantallaReal.current = false;
        fijarInmersivoRef.current(false);
      }
    };
    document.addEventListener("fullscreenchange", cambio);
    document.addEventListener("webkitfullscreenchange", cambio);
    return () => {
      document.removeEventListener("fullscreenchange", cambio);
      document.removeEventListener("webkitfullscreenchange", cambio);
      clearTimeout(finAncla.current);
      if (pantallaReal.current) {
        const salir = document.exitFullscreen || document.webkitExitFullscreen;
        try {
          salir?.call(document)?.catch?.(() => {});
        } catch {}
      }
    };
  }, []);

  // Oculta menú lateral, cabecera, miga de pan y pestañas de apuntes (ver globals.css)
  useEffect(() => {
    if (!inmersivo) return;
    const raiz = document.documentElement;
    raiz.classList.add("modo-inmersivo");
    return () => raiz.classList.remove("modo-inmersivo");
  }, [inmersivo]);

  // Al cambiar el tamaño, las hojas se vuelven a dibujar con el nuevo ancho (los trazos son
  // relativos a él) y se recoloca el scroll para no perder el sitio.
  useLayoutEffect(() => {
    const a = ancla.current;
    const el = contenedor.current;
    if (!a || !el || !tamanos) return;
    const p = aContenido(a, ancho);
    el.scrollTop = p.y;
    el.scrollLeft = p.x - el.clientWidth / 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ancho, inmersivo]);

  const anadirPagina = async () => {
    const paginas = doc.paginas + 1;
    const { error: e } = await supabase
      .from("documentos")
      .update({ paginas, editado_en: new Date().toISOString() })
      .eq("id", doc.id);
    if (e) return setError(e.message);
    alActualizarDoc({ ...doc, paginas });
    setTamanos((t) => [...t, A4]);
    requestAnimationFrame(() => {
      const el = contenedor.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
  };

  const cerrar = async () => {
    await vaciar();
    alCerrar();
  };

  const pincel = useMemo(
    () => ({
      herramienta,
      color: herramienta === "subrayador" ? colorSub : colorBoli,
      ancho: herramienta === "subrayador" ? GROSOR_SUBRAYADOR : GROSORES[grosor],
      soloLapiz,
    }),
    [herramienta, colorSub, colorBoli, grosor, soloLapiz]
  );

  // Estable para que Hoja (memorizada) no se vuelva a pintar cuando solo cambia el estado del guardado
  const alVerLapiz = useCallback(() => {
    if (!soloLapiz && hayTactil) cambiarSoloLapiz(true);
  }, [soloLapiz, hayTactil, cambiarSoloLapiz]);

  const textoEstado = {
    guardado: "Guardado",
    pendiente: "Sin guardar…",
    guardando: "Guardando…",
    error: "Sin conexión, reintentando",
  }[estado];

  return (
    <div
      className={`visor${incrustado ? " incrustado" : ""}${inmersivo ? " inmersivo" : ""}`}
      role={incrustado ? "region" : "dialog"}
      aria-label={doc.titulo}
      onPointerDownCapture={alEnfocar}
    >
      <header className="visor-barra">
        <div className="visor-fila">
          {!incrustado && (
            <button className="boton-texto visor-volver" onClick={cerrar}>
              ← Apuntes
            </button>
          )}
          <strong className="visor-titulo" title={doc.titulo}>
            {doc.titulo}
          </strong>
          <span className={`visor-estado ${estado}`} aria-live="polite">
            {textoEstado}
          </span>
          <span
            className={`en-directo${enDirecto ? " activo" : ""}`}
            title={
              enDirecto
                ? "En directo: lo que escribas aparece a la vez en tus otros dispositivos"
                : "Sin conexión en directo; se sincroniza al guardar"
            }
          >
            <span className="punto" aria-hidden="true" />
            <span className="en-directo-texto">{enDirecto ? "En directo" : "Sin directo"}</span>
          </span>
        </div>

        <div className="visor-fila herramientas-visor" role="toolbar" aria-label="Herramientas">
          <div className="grupo-herr" role="group" aria-label="Herramienta">
            {[
              ["boli", "Bolígrafo", "B"],
              ["subrayador", "Subrayador", "S"],
              ["borrador", "Borrador", "E"],
              ["texto", "Texto", "T"],
              ["mano", "Mover", "M"],
            ].map(([id, nombre, atajo]) => (
              <button
                key={id}
                className="herr"
                aria-pressed={herramienta === id}
                onClick={() => setHerramienta(id)}
                title={`${nombre} (${atajo})`}
              >
                <IconoHerr id={id} />
                <span className="herr-nombre">{nombre}</span>
              </button>
            ))}
          </div>

          {/* Los grupos se ocultan sin desaparecer para que la barra no cambie de alto al cambiar de herramienta */}
          <div
            className="grupo-herr"
            role="group"
            aria-label="Color"
            style={{ visibility: herramienta === "borrador" || herramienta === "mano" ? "hidden" : "visible" }}
          >
            {(herramienta === "subrayador" ? COLORES_SUBRAYADOR : COLORES_BOLI).map((c) => {
              const activo = herramienta === "subrayador" ? colorSub === c : colorBoli === c;
              return (
                <button
                  key={c}
                  className="muestra"
                  style={{ background: c }}
                  aria-pressed={activo}
                  aria-label={`Color ${c}`}
                  onClick={() => (herramienta === "subrayador" ? setColorSub(c) : setColorBoli(c))}
                />
              );
            })}
          </div>
          <div
            className="grupo-herr"
            role="group"
            aria-label="Grosor"
            style={{ visibility: herramienta === "boli" ? "visible" : "hidden" }}
          >
            {Object.keys(GROSORES).map((g) => (
              <button
                key={g}
                className="herr grosor"
                aria-pressed={grosor === g}
                aria-label={`Grosor ${g}`}
                onClick={() => {
                  setGrosor(g);
                  try {
                    localStorage.setItem("apuntesGrosor", g);
                  } catch {}
                }}
              >
                <span style={{ height: `${GROSORES[g] * 900}px` }} />
              </button>
            ))}
          </div>

          <div className="grupo-herr" role="group" aria-label="Historial">
            <button className="herr" onClick={deshacer} disabled={!historial.current.atras.length} title="Deshacer (Ctrl+Z)">
              <IconoHerr id="deshacer" />
            </button>
            <button className="herr" onClick={rehacer} disabled={!historial.current.adelante.length} title="Rehacer (Ctrl+Y)">
              <IconoHerr id="rehacer" />
            </button>
          </div>

          <div className="grupo-herr" role="group" aria-label="Zoom">
            <button className="herr" onClick={() => cambiarZoom(zoom - 0.25)} aria-label="Alejar">
              −
            </button>
            <button className="herr zoom-valor" onClick={() => cambiarZoom(1)} title="Ajustar al ancho">
              {Math.round(zoom * 100)}%
            </button>
            <button className="herr" onClick={() => cambiarZoom(zoom + 0.25)} aria-label="Acercar">
              +
            </button>
          </div>

          {salto && (
            <div className="grupo-herr" role="group" aria-label="Cambiar de documento">
              <button
                className="herr visor-salto"
                onClick={() => {
                  vaciar();
                  salto.alPulsar();
                }}
                title={salto.titulo}
              >
                <span aria-hidden="true">⇄</span>
                <span className="herr-nombre">{salto.texto}</span>
              </button>
            </div>
          )}

          <div className="grupo-herr" role="group" aria-label="Pantalla">
            <button
              className="herr"
              aria-pressed={inmersivo}
              onClick={() => fijarInmersivo(!inmersivo)}
              title={inmersivo ? "Salir de pantalla completa (Esc)" : "Pantalla completa"}
              aria-label={inmersivo ? "Salir de pantalla completa" : "Pantalla completa"}
            >
              <IconoHerr id={inmersivo ? "contraer" : "expandir"} />
            </button>
          </div>

          {hayTactil && (
            <label className="interruptor" title="Con el lápiz escribes y con el dedo te desplazas">
              <input
                type="checkbox"
                checked={soloLapiz}
                onChange={(e) => cambiarSoloLapiz(e.target.checked)}
              />
              <span>Solo lápiz</span>
            </label>
          )}
        </div>
      </header>

      <div className="visor-hojas" ref={contenedor} onScroll={alHacerScroll}>
        {error && <p className="fallo visor-aviso">{error}</p>}
        {!error && !tamanos && <p className="aviso visor-aviso">Abriendo…</p>}
        <div className="hojas-zoom" ref={zoomRef}>
        {tamanos?.map((t, i) => (
          <Hoja
            key={i}
            numero={i + 1}
            tamano={t}
            ancho={ancho}
            pdf={pdf}
            cuaderno={doc.tipo === "cuaderno"}
            datos={datos[i + 1] || VACIO}
            pincel={pincel}
            aplicar={aplicar}
            contenedor={contenedor}
            alVerLapiz={alVerLapiz}
            remoto={remotos[i + 1] || null}
            enviarVivo={enviarVivo}
            abortadores={abortadores}
            desplazador={desplazador}
          />
        ))}
        {doc.tipo === "cuaderno" && tamanos && (
          <button className="boton secundario anadir-pagina" onClick={anadirPagina}>
            Añadir página
          </button>
        )}
        </div>
      </div>

      {inmersivo && (
        <button className="salir-inmersivo" onClick={() => fijarInmersivo(false)} aria-label="Salir de pantalla completa">
          <IconoHerr id="contraer" />
        </button>
      )}

      {tamanos && (
        <span className="indicador-pagina">
          {paginaActual} / {tamanos.length}
        </span>
      )}
    </div>
  );
}

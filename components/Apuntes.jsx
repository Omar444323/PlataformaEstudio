"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MODULOS } from "../lib/horario";
import VisorApuntes from "./VisorApuntes";
import { PREFIJO_LIENZO, lienzoDe, apuntesDe, idEnUrl } from "./apuntes/util";
import PanelAhora from "./apuntes/PanelAhora";
import Carpetas from "./apuntes/Carpetas";

/* =====================================================================
   Espacio de apuntes: pestaña fija «Ahora», «Carpetas» y los documentos
   que abras. Con «Dividir», «Ahora» queda a la izquierda y lo demás a la derecha.
   ===================================================================== */

export default function Apuntes({ correo, alSalir }) {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState("");
  const [abiertas, setAbiertas] = useState([]); // ids de documentos abiertos como pestaña
  const [sel, setSel] = useState("ahora"); // "ahora" | "carpetas" | id de documento
  const [dividir, setDividir] = useState(false);
  const [foco, setFoco] = useState("izq");
  const [idAhora, setIdAhora] = useState(null); // documento que se ve en «Ahora»
  const [ancho, setAncho] = useState(1200);

  const cargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("documentos")
      .select("*")
      .order("editado_en", { ascending: false });
    if (error) {
      setError(
        error.code === "42P01" || error.code === "42703"
          ? "Falta actualizar la base de datos: ejecuta supabase/apuntes.sql en Supabase."
          : error.message
      );
      return;
    }
    setError("");
    setDocs(data);
  }, []);

  useEffect(() => {
    cargar();
    // lo que marque el otro como «activo» se ve al volver a la pestaña y cada minuto
    const alVolver = () => document.visibilityState === "visible" && cargar();
    document.addEventListener("visibilitychange", alVolver);
    const id = setInterval(cargar, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", alVolver);
      clearInterval(id);
    };
  }, [cargar]);

  // Preferencias del dispositivo y documento de la URL
  useEffect(() => {
    try {
      setDividir(localStorage.getItem("apuntesDividir") === "1");
    } catch {}
    const id = idEnUrl();
    if (id === "carpetas") setSel("carpetas");
    else if (id) {
      setAbiertas([id]);
      setSel(id);
    }
    const medir = () => setAncho(window.innerWidth);
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);

  useEffect(() => {
    const destino = sel === "ahora" ? "#apuntes" : sel === "carpetas" ? "#apuntes/carpetas" : `#apuntes/${sel}`;
    if (window.location.hash !== destino) history.replaceState(null, "", destino);
  }, [sel]);

  const cambiarDividir = () => {
    const v = !dividir;
    setDividir(v);
    if (v && sel === "ahora") setSel("carpetas");
    try {
      localStorage.setItem("apuntesDividir", v ? "1" : "0");
    } catch {}
  };

  // «junto»: id de la pestaña a cuyo lado se abre (si no, al final)
  const abrir = useCallback((doc, junto) => {
    setAbiertas((a) => {
      if (a.includes(doc.id)) return a;
      const i = junto ? a.indexOf(junto) : -1;
      return i < 0 ? [...a, doc.id] : [...a.slice(0, i + 1), doc.id, ...a.slice(i + 1)];
    });
    setSel(doc.id);
    setFoco("der");
  }, []);

  const cerrarPestana = (id) => {
    setAbiertas((a) => {
      const resto = a.filter((x) => x !== id);
      if (sel === id) setSel(resto[resto.length - 1] || (dividir ? "carpetas" : "ahora"));
      return resto;
    });
  };

  const actualizarDoc = useCallback((d) => setDocs((ds) => ds?.map((x) => (x.id === d.id ? d : x))), []);

  const porId = useMemo(() => Object.fromEntries((docs || []).map((d) => [d.id, d])), [docs]);
  const partido = dividir && ancho >= 700; // en pantallas estrechas no cabe partido

  // Salto de un toque entre los apuntes de un tema y su lienzo (lo crea si no existe)
  const saltando = useRef(false);
  const saltoDe = (d) => {
    const lista = docs || [];
    const irA = (destino) => {
      if (partido && destino.id === idAhora) return setFoco("izq");
      abrir(destino, d.id);
    };
    if (d.es_lienzo) {
      const destino = apuntesDe(lista, d);
      return destino && { texto: "Apuntes", titulo: `Ir a ${destino.titulo}`, alPulsar: () => irA(destino) };
    }
    const existente = lienzoDe(lista, d);
    return {
      texto: "Lienzo",
      titulo: existente ? `Ir a ${existente.titulo}` : "Crear el lienzo de este tema y abrirlo al lado",
      alPulsar: async () => {
        if (existente) return irA(existente);
        if (saltando.current) return;
        saltando.current = true;
        const { data, error } = await supabase
          .from("documentos")
          .insert({
            titulo: PREFIJO_LIENZO + d.titulo,
            tipo: "cuaderno",
            paginas: 1,
            asignatura: d.asignatura,
            es_lienzo: true,
            subido_por: correo,
          })
          .select()
          .single();
        saltando.current = false;
        if (error) return setError(error.message);
        await cargar();
        irA(data);
      },
    };
  };

  const comunes = { docs: docs || [], correo, recargar: cargar, abrir, actualizarDoc, setError, saltoDe };

  const renderPanel = (clave, lado) => {
    const enfocado = !partido || foco === lado;
    const alEnfocar = () => setFoco(lado);
    if (clave === "ahora")
      return <PanelAhora {...comunes} enfocado={enfocado} alEnfocar={alEnfocar} alVerDoc={setIdAhora} />;
    if (clave === "carpetas")
      return <Carpetas {...comunes} enfocado={enfocado} alEnfocar={alEnfocar} bloqueado={partido ? idAhora : null} />;
    const d = porId[clave];
    if (!d) return <p className="aviso panel-vacio">{docs ? "Este documento ya no existe." : "Cargando…"}</p>;
    if (partido && d.id === idAhora)
      return <p className="aviso panel-vacio">Este documento ya está abierto a la izquierda, en «Ahora».</p>;
    return (
      <VisorApuntes
        key={d.id}
        doc={d}
        correo={correo}
        incrustado
        enfocado={enfocado}
        alEnfocar={alEnfocar}
        alActualizarDoc={actualizarDoc}
        salto={saltoDe(d)}
      />
    );
  };

  const selDerecha = partido && sel === "ahora" ? "carpetas" : sel;

  return (
    <div className="espacio">
      <header className="espacio-barra">
        <button className="espacio-salir" onClick={alSalir} title="Volver al menú">
          ←<span className="espacio-salir-texto"> Menú</span>
        </button>
        <nav className="espacio-pestanas" aria-label="Pestañas de apuntes">
          {!partido && (
            <button className="espacio-pestana fija" aria-current={sel === "ahora" ? "page" : undefined} onClick={() => setSel("ahora")}>
              <span className="punto-ahora" aria-hidden="true" />
              Ahora
            </button>
          )}
          <button className="espacio-pestana fija" aria-current={selDerecha === "carpetas" ? "page" : undefined} onClick={() => setSel("carpetas")}>
            Carpetas
          </button>
          {abiertas.map((id) => {
            const d = porId[id];
            return (
              <span
                key={id}
                className="espacio-pestana"
                aria-current={selDerecha === id ? "page" : undefined}
                style={{ "--modulo": MODULOS[d?.asignatura]?.color || "var(--linea)" }}
              >
                <button className="espacio-pestana-abrir" onClick={() => setSel(id)} title={d?.titulo}>
                  {d ? d.titulo : "…"}
                </button>
                <button className="espacio-pestana-cerrar" onClick={() => cerrarPestana(id)} aria-label={`Cerrar ${d?.titulo || ""}`}>
                  ×
                </button>
              </span>
            );
          })}
        </nav>
        <button
          className="espacio-dividir"
          aria-pressed={dividir}
          onClick={cambiarDividir}
          title={ancho < 700 ? "La pantalla es demasiado estrecha para dividir" : "«Ahora» a la izquierda y otra pestaña a la derecha"}
        >
          <svg className="icono" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5h16v14H4zM12 5v14" />
          </svg>
          <span className="espacio-dividir-texto">Dividir</span>
        </button>
      </header>

      {error && (
        <p className="fallo espacio-error">
          {error}{" "}
          <button className="boton-texto" onClick={() => setError("")}>
            Cerrar
          </button>
        </p>
      )}

      <div className={`espacio-cuerpo${partido ? " partido" : ""}`}>
        {partido ? (
          <>
            <section className={`panel-espacio${foco === "izq" ? " enfocado" : ""}`}>{renderPanel("ahora", "izq")}</section>
            <section className={`panel-espacio${foco === "der" ? " enfocado" : ""}`}>{renderPanel(selDerecha, "der")}</section>
          </>
        ) : (
          <section className="panel-espacio">{renderPanel(sel, "izq")}</section>
        )}
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { horaDe, useTransporte } from "./transporte/datos";
import { useUbicacion, filtrarCercano, BarraUbicacion } from "./transporte/ubicacion";
import { useAvisosTransporte } from "./transporte/avisos";
import { textoMinutos, ParadaEMT, TrayectoCercanias } from "./transporte/piezas";
import Configurar from "./transporte/Configurar";

/* ---------- Pestaña ---------- */

export default function Transporte() {
  const [vista, setVista] = useState("ahora");
  return (
    <>
      <div className="selector" role="group" aria-label="Vista de transporte">
        {[
          ["ahora", "Ahora"],
          ["config", "Configurar"],
        ].map(([id, texto]) => (
          <button key={id} aria-pressed={vista === id} onClick={() => setVista(id)}>
            {texto}
          </button>
        ))}
      </div>
      {vista === "ahora" ? <Ahora irAConfig={() => setVista("config")} /> : <Configurar />}
    </>
  );
}

function elementosDe(datos) {
  return datos
    ? [
        ...datos.emt.paradas.map((p) => ({ ...p, _tipo: "emt" })),
        ...datos.cercanias.trayectos.map((t) => ({ ...t, _tipo: "cercanias" })),
      ].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
    : [];
}

function Ahora({ irAConfig }) {
  const { datos, error, cargando, recargar } = useTransporte();
  const ubi = useUbicacion();
  const avisos = useAvisosTransporte();
  const [verTodo, setVerTodo] = useState(false);

  const todos = elementosDe(datos);
  const { visibles, cerca } = filtrarCercano(todos, ubi.pos);
  const elementos = verTodo ? todos : visibles;

  return (
    <div className="tr">
      <p className="agenda-cabecera tr-cabecera">
        <span className="aviso">
          {datos ? `Actualizado a las ${horaDe(datos.generado)}` : "Cargando…"}
          {" · se refresca cada minuto con la app abierta"}
        </span>
        <button className="boton secundario" onClick={recargar} disabled={cargando}>
          {cargando ? "Actualizando…" : "Actualizar"}
        </button>
      </p>

      <BarraUbicacion ubi={ubi} cerca={cerca} verTodo={verTodo} setVerTodo={setVerTodo} />

      {error && <p className="fallo">{error}</p>}
      {avisos.error && <p className="fallo">{avisos.error}</p>}
      {datos?.emt.error && <p className="fallo">EMT: {datos.emt.error}</p>}
      {datos?.cercanias.error && <p className="fallo">Renfe: {datos.cercanias.error}</p>}

      {datos && elementos.length === 0 && (
        <section className="panel">
          <p>No tienes paradas ni trayectos activos.</p>
          <button className="boton" onClick={irAConfig}>
            Configurar
          </button>
        </section>
      )}

      <div className="tr-rejilla">
        {elementos.map((e) =>
          e._tipo === "emt" ? (
            <ParadaEMT key={e.id} p={e} avisos={avisos} />
          ) : (
            <TrayectoCercanias key={e.id} t={e} avisos={avisos} />
          )
        )}
      </div>
    </div>
  );
}

/* ---------- Bloque compacto para Inicio ---------- */

export function TransporteResumen({ ir }) {
  const { datos, error } = useTransporte();
  const ubi = useUbicacion();
  const { visibles, cerca } = filtrarCercano(elementosDe(datos), ubi.pos);
  const verIds = new Set(visibles.map((e) => e.id));

  // Lo inmediato: el próximo bus de cada parada, el próximo tren de cada trayecto y las
  // incidencias (las dos direcciones comparten avisos: se muestran una vez).
  const buses = [];
  const trenes = [];
  const alertas = new Map();
  let sinIncidencias = false;

  if (datos) {
    for (const p of datos.emt.paradas.filter((x) => verIds.has(x.id))) {
      const [a, b] = p.llegadas;
      buses.push({
        id: p.id,
        texto: p.error
          ? `${p.etiqueta}: sin datos`
          : a
            ? `${p.etiqueta} · ${p.parada}: ${textoMinutos(a)}${b ? `, luego ${textoMinutos(b)}` : ""}`
            : `${p.etiqueta} · ${p.parada}: sin llegadas ahora`,
      });
    }
    const tr = datos.cercanias.trayectos.filter((x) => verIds.has(x.id));
    for (const t of tr) {
      const prox = t.trenes?.find((x) => !x.cancelado);
      trenes.push({
        id: t.id,
        texto: prox
          ? `${t.etiqueta}: ${prox.saleReal}${prox.retrasoMin > 0 ? ` (+${prox.retrasoMin} min)` : ""}, en ${prox.minutos} min`
          : `${t.etiqueta}: ${t.estadoHorario === "sin_cargar" ? "horario sin cargar" : "sin trenes próximos"}`,
        retraso: prox?.retrasoMin > 0,
      });
      for (const i of t.incidencias || []) {
        const texto = i.texto.replace(/^#\S+\s*/, "");
        alertas.set(i.id, `${t.linea}: ${texto.length > 110 ? `${texto.slice(0, 110)}…` : texto}`);
      }
    }
    sinIncidencias = tr.length > 0 && alertas.size === 0 && tr.every((t) => t.incidencias);
  }

  return (
    <section className="bloque tr-resumen">
      <div className="bloque-cabecera">
        <h2>Transporte</h2>
        <button className="boton-texto" onClick={() => ir("transporte")}>
          Ver
        </button>
      </div>
      {!datos && !error && <p className="aviso">Cargando…</p>}
      {error && <p className="aviso">Sin datos de transporte ({error}).</p>}
      {cerca && <p className="tr-ubicacion aviso">Cerca de {cerca.nombre}</p>}
      {datos && !buses.length && !trenes.length && (
        <p className="aviso">
          <button className="boton-texto" onClick={() => ir("transporte")}>
            Configura tus paradas
          </button>
        </p>
      )}
      {buses.map((b) => (
        <p key={b.id} className="tr-resumen-linea">
          {b.texto}
        </p>
      ))}
      {trenes.map((t) => (
        <p key={t.id} className={`tr-resumen-linea${t.retraso ? " tr-retraso" : ""}`}>
          {t.texto}
        </p>
      ))}
      {[...alertas].map(([id, texto]) => (
        <p key={id} className="tr-resumen-linea tr-alerta">
          {texto}
        </p>
      ))}
      {sinIncidencias && <p className="tr-resumen-linea aviso">Cercanías sin incidencias</p>}
    </section>
  );
}

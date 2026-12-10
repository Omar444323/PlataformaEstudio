"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MODULOS, clasesDelDia, sesionesSemanales } from "../lib/horario";

// El límite real depende de la normativa del centro: por eso se puede ajustar.
const POR_DEFECTO = { limite: 15, semanas: 30, contarJustificadas: true };
const CLAVE_AJUSTES = "faltasAjustes";

function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fechaCorta(iso) {
  return new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short" }).format(
    new Date(`${iso}T12:00:00`)
  );
}

const redondo = (n) => Math.round(n * 10) / 10;

export default function Faltas() {
  const [faltas, setFaltas] = useState(null);
  const [error, setError] = useState("");
  const [ajustes, setAjustes] = useState(POR_DEFECTO);
  const [form, setForm] = useState({ modulo: "MP08", fecha: hoyISO(), horas: 1, justificada: false });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    try {
      const g = JSON.parse(localStorage.getItem(CLAVE_AJUSTES) || "null");
      if (g) setAjustes({ ...POR_DEFECTO, ...g });
    } catch {
      // ajustes corruptos: se quedan los de por defecto
    }
  }, []);

  const cambiarAjuste = (clave, valor) => {
    const nuevos = { ...ajustes, [clave]: valor };
    setAjustes(nuevos);
    localStorage.setItem(CLAVE_AJUSTES, JSON.stringify(nuevos));
  };

  const cargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("faltas")
      .select("id, modulo, fecha, horas, justificada")
      .order("fecha", { ascending: false })
      .order("creada_en", { ascending: false });
    if (error) {
      setError(
        /does not exist|schema cache/i.test(error.message)
          ? "Falta crear la tabla: ejecuta supabase/seguimiento.sql en Supabase."
          : error.message
      );
      return;
    }
    setError("");
    setFaltas(data);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const anadir = async (fila) => {
    setGuardando(true);
    const { error } = await supabase.from("faltas").insert(fila);
    setGuardando(false);
    if (error) setError(error.message);
    else cargar();
  };

  const borrar = async (id) => {
    const { error } = await supabase.from("faltas").delete().eq("id", id);
    if (error) setError(error.message);
    else setFaltas((f) => f.filter((x) => x.id !== id));
  };

  const justificar = async (falta) => {
    const { error } = await supabase
      .from("faltas")
      .update({ justificada: !falta.justificada })
      .eq("id", falta.id);
    if (error) setError(error.message);
    else setFaltas((f) => f.map((x) => (x.id === falta.id ? { ...x, justificada: !x.justificada } : x)));
  };

  const hoy = clasesDelDia(new Date().getDay());
  // Un módulo puede tener dos clases el mismo día: se da por apuntado cuando las horas de hoy
  // cubren todas sus clases de hoy.
  const yaHoy = (modulo) => {
    const apuntadas = (faltas ?? [])
      .filter((f) => f.fecha === hoyISO() && f.modulo === modulo)
      .reduce((s, f) => s + Number(f.horas), 0);
    const deHoy = hoy.filter((c) => c.modulo === modulo).reduce((s, c) => s + c.dura, 0);
    return apuntadas > 0 && apuntadas >= deHoy;
  };
  const semanales = sesionesSemanales();

  const resumen = Object.keys(MODULOS)
    .filter((m) => semanales[m])
    .map((m) => {
      const total = semanales[m] * ajustes.semanas;
      const maximo = (total * ajustes.limite) / 100;
      const propias = (faltas ?? []).filter((f) => f.modulo === m);
      const cuentan = propias
        .filter((f) => ajustes.contarJustificadas || !f.justificada)
        .reduce((s, f) => s + Number(f.horas), 0);
      const justificadas = propias.filter((f) => f.justificada).reduce((s, f) => s + Number(f.horas), 0);
      const uso = maximo ? cuentan / maximo : 0;
      return { m, ...MODULOS[m], total, maximo, cuentan, justificadas, uso };
    })
    .sort((a, b) => b.uso - a.uso);

  return (
    <div className="faltas">
      {error && <p className="fallo aviso-error">{error}</p>}

      <section className="panel">
        <h2>Falté hoy a…</h2>
        {hoy.length === 0 ? (
          <p className="aviso">Hoy no hay clase. Para otro día usa el formulario de abajo.</p>
        ) : (
          <div className="faltas-hoy">
            {hoy.map((c, i) => (
              <button
                key={`${c.modulo}-${i}`}
                className="boton secundario falta-rapida"
                style={{ "--modulo": c.color }}
                disabled={guardando || !faltas || yaHoy(c.modulo)}
                onClick={() => anadir({ modulo: c.modulo, fecha: hoyISO(), horas: c.dura })}
                title={yaHoy(c.modulo) ? "Ya está apuntada" : `Apuntar ${c.dura} h`}
              >
                <span className="falta-rapida-nombre">{c.corto || c.nombre}</span>
                <span className="aviso">
                  {c.inicio}–{c.fin} · {c.dura} h{yaHoy(c.modulo) ? " · apuntada" : ""}
                </span>
              </button>
            ))}
          </div>
        )}

        <details className="desplegable">
          <summary>Apuntar otro día</summary>
          <form
            className="fila-formulario"
            onSubmit={(e) => {
              e.preventDefault();
              anadir({ ...form, horas: Number(form.horas) });
            }}
          >
            <select
              className="entrada"
              value={form.modulo}
              onChange={(e) => setForm({ ...form, modulo: e.target.value })}
              aria-label="Módulo"
            >
              {Object.entries(MODULOS).map(([id, m]) => (
                <option key={id} value={id}>
                  {id} · {m.corto || m.nombre}
                </option>
              ))}
            </select>
            <input
              type="date"
              className="entrada corta-fecha"
              value={form.fecha}
              max={hoyISO()}
              onChange={(e) => setForm({ ...form, fecha: e.target.value })}
              aria-label="Fecha"
            />
            <input
              type="number"
              className="entrada corta"
              min="0.5"
              max="12"
              step="0.5"
              value={form.horas}
              onChange={(e) => setForm({ ...form, horas: e.target.value })}
              aria-label="Horas"
            />
            <label className="casilla">
              <input
                type="checkbox"
                checked={form.justificada}
                onChange={(e) => setForm({ ...form, justificada: e.target.checked })}
              />
              Justificada
            </label>
            <button className="boton" disabled={guardando}>
              Apuntar
            </button>
          </form>
        </details>
      </section>

      <section className="panel">
        <h2>Margen por módulo</h2>
        {!faltas && !error && <p className="aviso">Cargando…</p>}
        {faltas && (
          <ul className="faltas-modulos">
            {resumen.map((r) => {
              const quedan = redondo(r.maximo - r.cuentan);
              const estado = r.uso >= 1 ? "pasado" : r.uso >= 0.75 ? "cerca" : "";
              return (
                <li key={r.m} className={`falta-modulo ${estado}`} style={{ "--modulo": r.color }}>
                  <div className="falta-modulo-cabecera">
                    <strong>{r.corto || r.nombre}</strong>
                    <span className="falta-modulo-cifra">
                      {redondo(r.cuentan)} / {redondo(r.maximo)} h
                    </span>
                  </div>
                  <span className="barra-faltas" role="presentation">
                    <span style={{ width: `${Math.min(100, r.uso * 100)}%` }} />
                  </span>
                  <span className="aviso">
                    {quedan > 0 ? `Te quedan ${quedan} h` : "Has llegado al límite"}
                    {r.justificadas > 0 && ` · ${redondo(r.justificadas)} h justificadas`}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <details className="desplegable">
          <summary>Cómo se calcula</summary>
          <p className="aviso">
            Horas del curso = sesiones semanales del horario × semanas lectivas. El máximo es ese total por el
            porcentaje. Comprueba ambos datos con la normativa de tu centro: los de por defecto son una estimación.
          </p>
          <p className="ajustes">
            <label>
              Límite (%)
              <input
                type="number"
                className="entrada corta"
                min="1"
                max="100"
                value={ajustes.limite}
                onChange={(e) => cambiarAjuste("limite", Number(e.target.value) || POR_DEFECTO.limite)}
              />
            </label>
            <label>
              Semanas lectivas
              <input
                type="number"
                className="entrada corta"
                min="1"
                max="45"
                value={ajustes.semanas}
                onChange={(e) => cambiarAjuste("semanas", Number(e.target.value) || POR_DEFECTO.semanas)}
              />
            </label>
            <label className="casilla">
              <input
                type="checkbox"
                checked={ajustes.contarJustificadas}
                onChange={(e) => cambiarAjuste("contarJustificadas", e.target.checked)}
              />
              Las justificadas cuentan
            </label>
          </p>
        </details>
      </section>

      {faltas?.length > 0 && (
        <section className="panel">
          <h2>Faltas apuntadas</h2>
          <ul className="lista-faltas">
            {faltas.map((f) => (
              <li key={f.id} style={{ "--modulo": MODULOS[f.modulo]?.color }}>
                <span className="lista-faltas-fecha">{fechaCorta(f.fecha)}</span>
                <span className="lista-faltas-modulo">
                  {MODULOS[f.modulo]?.corto || MODULOS[f.modulo]?.nombre || f.modulo}
                </span>
                <span className="aviso">{redondo(Number(f.horas))} h</span>
                <button className="boton-texto" onClick={() => justificar(f)}>
                  {f.justificada ? "justificada" : "sin justificar"}
                </button>
                <button className="boton-texto" onClick={() => borrar(f.id)} aria-label="Borrar falta">
                  borrar
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

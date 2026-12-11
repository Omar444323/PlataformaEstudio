"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { sinTildes, llamar, cargarHorario } from "./datos";

/* ---------- Configuración ---------- */

const VACIO = { tipo: "emt", etiqueta: "", parada: "", linea: "", origen: null, destino: null };

export default function Configurar() {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState("");
  const [editando, setEditando] = useState(null); // null | "nueva" | id
  const [estado, setEstado] = useState("");

  const leer = useCallback(async () => {
    const { data, error } = await supabase
      .from("transporte_config")
      .select("*")
      .order("orden", { ascending: true })
      .order("creado_en", { ascending: true });
    if (error) setError(error.message);
    else setFilas(data);
  }, []);

  useEffect(() => {
    leer();
  }, [leer]);

  const actualizar = async (id, cambios) => {
    const { error } = await supabase.from("transporte_config").update(cambios).eq("id", id);
    if (error) setError(error.message);
    await leer();
  };

  // Intercambia el orden con la vecina. Si dos tenían el mismo número, se renumera todo.
  const mover = async (i, paso) => {
    const j = i + paso;
    if (j < 0 || j >= filas.length) return;
    const nuevas = [...filas];
    [nuevas[i], nuevas[j]] = [nuevas[j], nuevas[i]];
    await Promise.all(
      nuevas.map((f, k) =>
        f.orden === k + 1 ? null : supabase.from("transporte_config").update({ orden: k + 1 }).eq("id", f.id)
      )
    );
    await leer();
  };

  const recargarHorario = async () => {
    setEstado("Cargando el horario de Renfe…");
    try {
      const r = await cargarHorario();
      setEstado(`Horario cargado: ${r.pasos} pasos de tren por ${r.codigos.length} estaciones.`);
    } catch (e) {
      setEstado(e.message);
    }
  };

  const guardado = async (tipo) => {
    setEditando(null);
    await leer();
    if (tipo === "cercanias") recargarHorario();
  };

  if (error) return <section className="panel"><p className="fallo">{error}</p></section>;
  if (!filas) return <section className="panel"><p className="aviso">Cargando…</p></section>;

  return (
    <section className="panel tr-config">
      {filas.length === 0 && <p className="aviso">Aún no sigues ninguna parada ni trayecto.</p>}

      <ul className="tr-config-lista">
        {filas.map((f, i) => (
          <li key={f.id} className={f.activo ? "" : "tr-inactiva"}>
            {editando === f.id ? (
              <Formulario inicial={f} orden={f.orden} alGuardar={guardado} alCancelar={() => setEditando(null)} />
            ) : (
              <div className="tr-config-fila">
                <span className="etiqueta">{f.tipo === "emt" ? "Bus" : "Tren"}</span>
                <span className="tr-config-texto">
                  <strong>{f.etiqueta}</strong>
                  <span className="aviso">
                    {f.tipo === "emt"
                      ? ` · parada ${f.parada}${f.linea ? `, línea ${f.linea}` : ", todas las líneas"}`
                      : ` · ${f.linea || "cualquier línea"}, ${f.origen} → ${f.destino}`}
                    {!f.activo && " · desactivada"}
                  </span>
                </span>
                <span className="tr-config-botones">
                  <button className="boton-texto" onClick={() => mover(i, -1)} disabled={i === 0} aria-label="Subir">
                    ↑
                  </button>
                  <button
                    className="boton-texto"
                    onClick={() => mover(i, 1)}
                    disabled={i === filas.length - 1}
                    aria-label="Bajar"
                  >
                    ↓
                  </button>
                  <button className="boton-texto" onClick={() => actualizar(f.id, { activo: !f.activo })}>
                    {f.activo ? "Desactivar" : "Activar"}
                  </button>
                  <button className="boton-texto" onClick={() => setEditando(f.id)}>
                    Editar
                  </button>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>

      {editando === "nueva" ? (
        <Formulario
          inicial={VACIO}
          orden={Math.max(0, ...filas.map((f) => f.orden)) + 1}
          alGuardar={guardado}
          alCancelar={() => setEditando(null)}
        />
      ) : (
        <p className="fila-formulario">
          <button className="boton" onClick={() => setEditando("nueva")}>
            Añadir parada o trayecto
          </button>
          <button className="boton secundario" onClick={recargarHorario}>
            Recargar horario de Cercanías
          </button>
        </p>
      )}
      {estado && <p className="aviso">{estado}</p>}
    </section>
  );
}

function Formulario({ inicial, orden, alGuardar, alCancelar }) {
  const [f, setF] = useState({ ...VACIO, ...inicial, parada: inicial.parada || "", linea: inicial.linea || "" });
  const [origen, setOrigen] = useState(null); // { codigo, nombre }
  const [destino, setDestino] = useState(null);
  const [infoParada, setInfoParada] = useState(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const cambiar = (k) => (e) => setF({ ...f, [k]: e.target.value });

  // Si la fila trae código, se muestra su nombre; si trae nombre (filas antiguas), se resuelve aquí.
  useEffect(() => {
    const resolver = async (v, poner) => {
      if (!v) return;
      const q = supabase.from("cercanias_estaciones").select("stop_id, nombre").limit(1);
      const { data } = /^\d{4,5}$/.test(v) ? await q.eq("stop_id", v) : await q.eq("nombre_busqueda", sinTildes(v));
      poner(data?.[0] ? { codigo: data[0].stop_id, nombre: data[0].nombre } : { codigo: null, nombre: v });
    };
    if (inicial.tipo === "cercanias") {
      resolver(inicial.origen, setOrigen);
      resolver(inicial.destino, setDestino);
    }
  }, [inicial]);

  const comprobarParada = async (id = f.parada) => {
    setError("");
    setInfoParada(null);
    try {
      const r = await llamar(`?accion=parada&id=${encodeURIComponent(id)}`);
      setInfoParada(r.parada);
    } catch (e) {
      setError(e.message);
    }
  };

  const guardar = async () => {
    setError("");
    const fila = { tipo: f.tipo, etiqueta: f.etiqueta.trim(), linea: f.linea.trim() || null };
    if (f.tipo === "emt") {
      fila.parada = String(f.parada).replace(/\D/g, "");
      fila.origen = null;
      fila.destino = null;
      if (!fila.parada) return setError("Falta el número de parada.");
      if (!fila.etiqueta) fila.etiqueta = fila.linea ? `Bus ${fila.linea}` : `Parada ${fila.parada}`;
    } else {
      // Se guardan los códigos de estación, no los nombres: así la consulta no tiene que buscarlos.
      if (!origen?.codigo || !destino?.codigo) return setError("Elige origen y destino de la lista.");
      fila.parada = null;
      fila.origen = origen.codigo;
      fila.destino = destino.codigo;
      fila.linea = fila.linea ? fila.linea.replace(/[\s-]/g, "").toUpperCase() : null;
      if (!fila.etiqueta) fila.etiqueta = `${fila.linea || "Tren"} a ${destino.nombre}`;
    }
    setGuardando(true);
    const { error } = inicial.id
      ? await supabase.from("transporte_config").update(fila).eq("id", inicial.id)
      : await supabase.from("transporte_config").insert({ ...fila, orden });
    setGuardando(false);
    if (error) return setError(error.message);
    alGuardar(fila.tipo);
  };

  return (
    <div className="tr-formulario">
      {!inicial.id && (
        <div className="selector" role="group" aria-label="Tipo">
          {[
            ["emt", "Autobús EMT"],
            ["cercanias", "Cercanías"],
          ].map(([id, texto]) => (
            <button key={id} aria-pressed={f.tipo === id} onClick={() => setF({ ...f, tipo: id })}>
              {texto}
            </button>
          ))}
        </div>
      )}

      <label className="tr-campo">
        <span>Nombre que verás</span>
        <input className="entrada" value={f.etiqueta} onChange={cambiar("etiqueta")} placeholder="Opcional" />
      </label>

      {f.tipo === "emt" ? (
        <>
          <div className="tr-campo">
            <span>Parada</span>
            <div className="fila-formulario">
              <input
                className="entrada corta"
                inputMode="numeric"
                value={f.parada}
                onChange={cambiar("parada")}
                placeholder="Nº"
                aria-label="Número de parada"
              />
              <button className="boton secundario" onClick={() => comprobarParada()} disabled={!f.parada}>
                Comprobar
              </button>
            </div>
            {infoParada && (
              <p className="aviso">
                {infoParada.nombre} · líneas {infoParada.lineas.map((l) => l.linea).join(", ")}
              </p>
            )}
            <BuscarParadaEMT
              alElegir={(p) => {
                setF((x) => ({ ...x, parada: p.id }));
                comprobarParada(p.id);
              }}
            />
          </div>
          <label className="tr-campo">
            <span>Línea</span>
            <input
              className="entrada corta"
              value={f.linea}
              onChange={cambiar("linea")}
              placeholder="Todas"
              list="tr-lineas-parada"
            />
            {infoParada && (
              <datalist id="tr-lineas-parada">
                {infoParada.lineas.map((l) => (
                  <option key={l.linea} value={l.linea} />
                ))}
              </datalist>
            )}
          </label>
        </>
      ) : (
        <>
          <label className="tr-campo">
            <span>Línea</span>
            <input className="entrada corta" value={f.linea} onChange={cambiar("linea")} placeholder="C5" />
          </label>
          <BuscarEstacion etiqueta="Origen" valor={origen} alElegir={setOrigen} />
          <BuscarEstacion etiqueta="Destino" valor={destino} alElegir={setDestino} />
          <p className="aviso">
            Solo se muestran los trenes que van de origen a destino, en ese sentido.
          </p>
        </>
      )}

      {error && <p className="fallo">{error}</p>}
      <p className="fila-formulario">
        <button className="boton" onClick={guardar} disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar"}
        </button>
        <button className="boton secundario" onClick={alCancelar}>
          Cancelar
        </button>
      </p>
    </div>
  );
}

// La EMT no busca paradas por su nombre; sí por calle (y número, si se escribe al final).
function BuscarParadaEMT({ alElegir }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);
  const [error, setError] = useState("");

  const buscar = async () => {
    setError("");
    setRes(null);
    try {
      const r = await llamar(`?accion=calle&q=${encodeURIComponent(q)}`);
      setRes(r.paradas);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <details className="desplegable tr-buscar">
      <summary>No sé el número: buscar por calle</summary>
      <div className="fila-formulario">
        <input
          className="entrada"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && buscar()}
          placeholder="Calle y número, p. ej. Gran Vía 30"
          aria-label="Calle"
        />
        <button className="boton secundario" onClick={buscar} disabled={q.trim().length < 3}>
          Buscar
        </button>
      </div>
      {error && <p className="fallo">{error}</p>}
      {res?.length === 0 && <p className="aviso">No hay paradas cerca de esa calle.</p>}
      {res?.length > 0 && (
        <ul className="lista-simple tr-resultados">
          {res.map((p) => (
            <li key={p.id}>
              <button className="fila-nota" onClick={() => alElegir(p)}>
                <span className="fila-titulo">
                  {p.id} · {p.nombre}
                </span>
                <span className="fila-fecha">{p.lineas.join(", ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function BuscarEstacion({ etiqueta, valor, alElegir }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);

  useEffect(() => {
    const t = sinTildes(q);
    if (t.length < 3) {
      setRes(null);
      return;
    }
    const id = setTimeout(async () => {
      const { data } = await supabase
        .from("cercanias_estaciones")
        .select("stop_id, nombre")
        .ilike("nombre_busqueda", `%${t}%`)
        .order("nombre")
        .limit(8);
      setRes(data || []);
    }, 250);
    return () => clearTimeout(id);
  }, [q]);

  return (
    <div className="tr-campo">
      <span>{etiqueta}</span>
      {valor?.codigo ? (
        <p className="fila-formulario">
          <strong>{valor.nombre}</strong>
          <span className="aviso">código {valor.codigo}</span>
          <button className="boton-texto" onClick={() => alElegir(null)}>
            Cambiar
          </button>
        </p>
      ) : (
        <>
          {valor?.nombre && <p className="aviso">“{valor.nombre}” no está en la lista de Renfe; elígela de nuevo.</p>}
          <input
            className="entrada"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Escribe el nombre de la estación"
            aria-label={etiqueta}
          />
          {res?.length === 0 && (
            <p className="aviso">
              No hay coincidencias. Si la lista está vacía, pulsa «Recargar horario de Cercanías».
            </p>
          )}
          {res?.length > 0 && (
            <ul className="lista-simple tr-resultados">
              {res.map((e) => (
                <li key={e.stop_id}>
                  <button
                    className="fila-nota"
                    onClick={() => {
                      alElegir({ codigo: e.stop_id, nombre: e.nombre });
                      setQ("");
                    }}
                  >
                    <span className="fila-titulo">{e.nombre}</span>
                    <span className="fila-fecha">{e.stop_id}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

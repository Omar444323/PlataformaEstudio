import { useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { abrirPdf } from "../../lib/pdf";
import { MODULOS } from "../../lib/horario";
import BlocNotas from "../BlocNotas";
import { MAX_MB, SIN_CARPETA, nombreCorto, PREFIJO_LIENZO, lienzoDe } from "./util";

/* =====================================================================
   Carpetas: una por asignatura (+ «Sin carpeta» si hay algo suelto)
   ===================================================================== */

export default function Carpetas(props) {
  const { docs } = props;
  const [abierta, setAbierta] = useState(null);

  if (abierta) return <Carpeta {...props} codigo={abierta} alVolver={() => setAbierta(null)} />;

  const normales = docs; // los lienzos cuentan como un documento más de la carpeta
  const sueltos = normales.filter((d) => !d.asignatura || !MODULOS[d.asignatura]);

  return (
    <div className="carpetas">
      <ul className="rejilla-carpetas">
        {Object.entries(MODULOS).map(([codigo, m]) => {
          const suyos = normales.filter((d) => d.asignatura === codigo);
          const activos = suyos.filter((d) => d.activo).length;
          return (
            <li key={codigo}>
              <button className="carpeta" style={{ "--modulo": m.color }} onClick={() => setAbierta(codigo)}>
                <span className="carpeta-pestana" aria-hidden="true" />
                <span className="carpeta-codigo">{codigo}</span>
                <span className="carpeta-nombre">{m.nombre}</span>
                <span className="carpeta-meta">
                  {suyos.length} {suyos.length === 1 ? "documento" : "documentos"}
                  {activos > 0 && <span className="etiqueta ahora">{activos} activo{activos > 1 ? "s" : ""}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {sueltos.length > 0 && (
          <li>
            <button className="carpeta sin" onClick={() => setAbierta(SIN_CARPETA)}>
              <span className="carpeta-pestana" aria-hidden="true" />
              <span className="carpeta-codigo">—</span>
              <span className="carpeta-nombre">Sin carpeta</span>
              <span className="carpeta-meta">{sueltos.length} por ordenar</span>
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

function Carpeta({ codigo, alVolver, docs, correo, recargar, abrir, actualizarDoc, setError }) {
  const [vista, setVista] = useState("docs"); // docs | notas
  const [subiendo, setSubiendo] = useState("");
  const [creando, setCreando] = useState(false); // false | "cuaderno" | "lienzo"
  const refArchivo = useRef(null);
  const sin = codigo === SIN_CARPETA;
  const m = MODULOS[codigo];

  const deAqui = docs.filter((d) => (sin ? !d.asignatura || !MODULOS[d.asignatura] : d.asignatura === codigo));
  // Cada lienzo de tema justo debajo de sus apuntes; los lienzos sueltos, arriba
  const emparejados = new Set();
  const conLienzo = deAqui
    .filter((d) => !d.es_lienzo)
    .flatMap((d) => {
      const l = lienzoDe(deAqui, d);
      if (!l) return [d];
      emparejados.add(l.id);
      return [d, l];
    });
  const lista = [...deAqui.filter((d) => d.es_lienzo && !emparejados.has(d.id)), ...conLienzo];

  const subir = async (archivos) => {
    const todos = [...archivos];
    for (const [i, archivo] of todos.entries()) {
      const prefijo = todos.length > 1 ? `(${i + 1}/${todos.length}) ` : "";
      if (!/\.pdf$/i.test(archivo.name) && archivo.type !== "application/pdf") {
        setError(`${archivo.name} no es un PDF. Si es un Word, ábrelo y usa Archivo → Guardar como → PDF.`);
        continue;
      }
      if (archivo.size > MAX_MB * 1024 * 1024) {
        setError(`${archivo.name} ocupa más de ${MAX_MB} MB.`);
        continue;
      }
      try {
        setSubiendo(`${prefijo}Leyendo ${archivo.name}…`);
        const documento = await abrirPdf((await archivo.arrayBuffer()).slice(0));
        const paginas = documento.numPages;
        documento.destroy();
        setSubiendo(`${prefijo}Subiendo ${archivo.name}…`);
        const ruta = `${crypto.randomUUID()}.pdf`;
        const { error: e1 } = await supabase.storage.from("apuntes").upload(ruta, archivo, { contentType: "application/pdf" });
        if (e1) throw e1;
        const { error: e2 } = await supabase.from("documentos").insert({
          titulo: archivo.name.replace(/\.pdf$/i, ""),
          tipo: "pdf",
          ruta,
          paginas,
          asignatura: sin ? null : codigo,
          subido_por: correo,
        });
        if (e2) {
          await supabase.storage.from("apuntes").remove([ruta]);
          throw e2;
        }
      } catch (e) {
        setError(`No se pudo subir ${archivo.name}: ${e.message}`);
      }
    }
    setSubiendo("");
    if (refArchivo.current) refArchivo.current.value = "";
    recargar();
  };

  const crearCuaderno = async (titulo, es_lienzo = false) => {
    const { data, error } = await supabase
      .from("documentos")
      .insert({ titulo, tipo: "cuaderno", paginas: 1, asignatura: sin ? null : codigo, es_lienzo, subido_por: correo })
      .select()
      .single();
    if (error) return setError(error.message);
    setCreando(false);
    await recargar();
    abrir(data);
  };

  const cambiar = async (d, cambios) => {
    const { error } = await supabase.from("documentos").update(cambios).eq("id", d.id);
    if (error) return setError(error.message);
    actualizarDoc({ ...d, ...cambios });
  };

  const renombrar = async (d) => {
    const titulo = prompt("Nuevo nombre", d.titulo)?.trim();
    if (!titulo || titulo === d.titulo) return;
    // el lienzo del tema sigue al PDF para no perder la pareja
    const pareja = d.es_lienzo ? null : lienzoDe(docs, d);
    await cambiar(d, { titulo });
    if (pareja) await cambiar(pareja, { titulo: PREFIJO_LIENZO + titulo });
  };

  const borrar = async (d) => {
    if (!confirm(`¿Borrar "${d.titulo}"? Se borran también las anotaciones de los dos.`)) return;
    if (d.ruta) await supabase.storage.from("apuntes").remove([d.ruta]);
    const { error } = await supabase.from("documentos").delete().eq("id", d.id);
    if (error) setError(error.message);
    recargar();
  };

  return (
    <div className="carpeta-vista" style={{ "--modulo": m?.color || "var(--linea)" }}>
      <div className="carpeta-cabecera">
        <button className="boton-texto" onClick={alVolver}>
          ← Carpetas
        </button>
        <h2>
          {!sin && <span className="carpeta-codigo">{codigo}</span>} {sin ? "Sin carpeta" : m.nombre}
        </h2>
        {!sin && (
          <div className="selector" role="group" aria-label="Contenido de la carpeta">
            {[
              ["docs", "Documentos"],
              ["notas", "Bloc de notas"],
            ].map(([id, t]) => (
              <button key={id} aria-pressed={vista === id} onClick={() => setVista(id)}>
                {t}
              </button>
            ))}
          </div>
        )}
      </div>

      {vista === "notas" && !sin && <BlocNotas key={codigo} asignatura={codigo} correo={correo} />}

      {(vista === "docs" || sin) && (
        <div className="carpeta-docs">
          <div className="apuntes-acciones">
            <button className="boton" onClick={() => refArchivo.current?.click()} disabled={!!subiendo}>
              Subir PDF
            </button>
            <button className="boton secundario" onClick={() => setCreando((v) => (v === "cuaderno" ? false : "cuaderno"))}>
              Cuaderno nuevo
            </button>
            <button className="boton secundario" onClick={() => setCreando((v) => (v === "lienzo" ? false : "lienzo"))}>
              Nuevo lienzo
            </button>
            <input
              ref={refArchivo}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => e.target.files?.length && subir(e.target.files)}
            />
            {subiendo && <span className="aviso">{subiendo}</span>}
          </div>

          {creando === "cuaderno" && <FormCuaderno alCrear={(t) => crearCuaderno(t)} alCancelar={() => setCreando(false)} />}
          {creando === "lienzo" && (
            <FormCuaderno
              key="lienzo"
              inicial={sin ? "Lienzo" : PREFIJO_LIENZO + nombreCorto(codigo)}
              etiqueta="Nombre del lienzo"
              alCrear={(t) => crearCuaderno(t, true)}
              alCancelar={() => setCreando(false)}
            />
          )}

          {lista.length === 0 && (
            <div className="vacio-apuntes">
              <p>Esta carpeta está vacía. Sube un PDF o crea un cuaderno o un lienzo.</p>
            </div>
          )}

          <ul className="lista-docs">
            {lista.map((d) => (
              <li key={d.id} className={`fila-doc${d.activo ? " activo" : ""}${d.es_lienzo ? " es-lienzo" : ""}`}>
                <button className="fila-doc-abrir" onClick={() => abrir(d)}>
                  <span className={`fila-doc-tipo ${d.es_lienzo ? "lienzo" : d.tipo}`}>
                    {d.es_lienzo ? (
                      <>
                        <svg className="icono" viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M4 20c3 0 4-1.5 4-3.5S9.5 13 11 13s3 1 3 3M14.5 12.5 20 5l-1-1-7.5 5.5" />
                        </svg>
                        Lienzo
                      </>
                    ) : d.tipo === "pdf" ? (
                      "PDF"
                    ) : (
                      "Cuaderno"
                    )}
                  </span>
                  <span className="fila-doc-titulo">{d.titulo}</span>
                  <span className="fila-doc-meta">
                    {d.paginas} pág. · {d.subido_por === correo ? "tuyo" : d.subido_por?.split("@")[0]} ·{" "}
                    {new Date(d.editado_en).toLocaleDateString("es-ES", { day: "numeric", month: "short" })}
                  </span>
                </button>
                <div className="fila-doc-acciones">
                  {!d.es_lienzo && (
                    <label className="interruptor activo-switch" title="Los documentos activos salen en «Ahora» durante la clase">
                      <input type="checkbox" checked={!!d.activo} onChange={(e) => cambiar(d, { activo: e.target.checked })} />
                      <span>{d.activo ? "Activo en clase" : "Activo"}</span>
                    </label>
                  )}
                  <button className="boton-texto" onClick={() => renombrar(d)}>
                    Renombrar
                  </button>
                  <select
                    className="selector-asignatura"
                    value={d.asignatura || ""}
                    onChange={(e) => cambiar(d, { asignatura: e.target.value || null })}
                    aria-label="Mover a carpeta"
                  >
                    <option value="">Sin carpeta</option>
                    {Object.entries(MODULOS).map(([k, mm]) => (
                      <option key={k} value={k}>
                        {k} · {mm.corto || mm.nombre}
                      </option>
                    ))}
                  </select>
                  {d.subido_por === correo && (
                    <button className="boton-texto" onClick={() => borrar(d)}>
                      Borrar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FormCuaderno({ alCrear, alCancelar, inicial = "", etiqueta = "Título del cuaderno" }) {
  const [titulo, setTitulo] = useState(inicial);
  return (
    <form
      className="form-cuaderno"
      onSubmit={(e) => {
        e.preventDefault();
        alCrear(titulo.trim() || "Cuaderno sin título");
      }}
    >
      <input
        className="entrada"
        autoFocus
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        placeholder="Título, p. ej. Tema 3 · Nóminas"
        aria-label={etiqueta}
      />
      <button className="boton" type="submit">
        Crear y abrir
      </button>
      <button className="boton-texto" type="button" onClick={alCancelar}>
        Cancelar
      </button>
    </form>
  );
}

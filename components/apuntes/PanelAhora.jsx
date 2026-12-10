import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { MODULOS, clasesDelDia, momento, aMinutos } from "../../lib/horario";
import VisorApuntes from "../VisorApuntes";
import BlocNotas from "../BlocNotas";
import { nombreCorto } from "./util";
import LienzoAsignatura from "./LienzoAsignatura";

/* =====================================================================
   «Ahora»: lo que toca según el horario y los documentos marcados como activos
   ===================================================================== */

function asignaturaDelMomento() {
  const m = momento();
  if (m.ahora) return { codigo: m.ahora.modulo, motivo: `En clase hasta las ${m.ahora.fin}` };
  if (m.siguiente) {
    const falta = aMinutos(m.siguiente.inicio) - m.min;
    if (falta <= 30 || m.enRecreo)
      return { codigo: m.siguiente.modulo, motivo: `Empieza a las ${m.siguiente.inicio}` };
  }
  return { codigo: null, motivo: m.clases.length ? "Ahora no tienes clase" : "Hoy no hay clase" };
}

export default function PanelAhora({ docs, correo, recargar, abrir, actualizarDoc, setError, saltoDe, enfocado, alEnfocar, alVerDoc }) {
  const [auto, setAuto] = useState(() => ({ codigo: null, motivo: "" }));
  const [elegida, setElegida] = useState(null); // si eliges otra asignatura a mano
  const [vista, setVista] = useState("doc"); // doc | notas | lienzo
  const [docSel, setDocSel] = useState(null);

  useEffect(() => {
    const actualizar = () => setAuto(asignaturaDelMomento());
    actualizar();
    const id = setInterval(actualizar, 30_000);
    return () => clearInterval(id);
  }, []);

  const codigo = elegida || auto.codigo;
  const hoy = useMemo(() => {
    const vistos = new Set();
    return clasesDelDia(new Date().getDay()).filter((c) => !vistos.has(c.modulo) && vistos.add(c.modulo));
  }, []);

  const deLaAsignatura = docs.filter((d) => d.asignatura === codigo && !d.es_lienzo);
  const activos = deLaAsignatura.filter((d) => d.activo);
  const actual = activos.find((d) => d.id === docSel) || activos[0] || null;

  useEffect(() => {
    alVerDoc(vista === "doc" ? actual?.id || null : null);
  }, [vista, actual?.id, alVerDoc]);
  useEffect(() => () => alVerDoc(null), [alVerDoc]);

  const marcar = async (d, activo) => {
    const { error } = await supabase.from("documentos").update({ activo }).eq("id", d.id);
    if (error) return setError(error.message);
    actualizarDoc({ ...d, activo });
    if (activo) setDocSel(d.id);
  };

  const m = MODULOS[codigo];

  return (
    <div className="ahora" style={{ "--modulo": m?.color || "var(--linea)" }}>
      <div className="ahora-barra">
        <div className="ahora-asignatura">
          <span className="ahora-motivo">{elegida ? "Elegida a mano" : auto.motivo}</span>
          <strong>{codigo ? m?.nombre : "Elige una asignatura"}</strong>
        </div>
        <div className="ahora-chips" role="group" aria-label="Asignatura">
          {hoy.map((c) => (
            <button
              key={c.modulo}
              className="chip"
              style={{ "--modulo": c.color }}
              aria-pressed={codigo === c.modulo}
              onClick={() => setElegida(c.modulo === auto.codigo ? null : c.modulo)}
              title={c.nombre}
            >
              {c.corto || c.nombre}
            </button>
          ))}
          <select
            className="chip chip-select"
            value=""
            onChange={(e) => e.target.value && setElegida(e.target.value)}
            aria-label="Otra asignatura"
          >
            <option value="">Otra…</option>
            {Object.entries(MODULOS).map(([k, mm]) => (
              <option key={k} value={k}>
                {k} · {mm.corto || mm.nombre}
              </option>
            ))}
          </select>
          {elegida && (
            <button className="boton-texto" onClick={() => setElegida(null)}>
              Volver al horario
            </button>
          )}
        </div>
      </div>

      {codigo && (
        <div className="ahora-sub">
          <div className="selector" role="group" aria-label="Qué ver">
            {[
              ["doc", "Documento de clase"],
              ["notas", "Bloc de notas"],
              ["lienzo", "Lienzo"],
            ].map(([id, t]) => (
              <button key={id} aria-pressed={vista === id} onClick={() => setVista(id)}>
                {t}
              </button>
            ))}
          </div>
          {vista === "doc" && activos.length > 1 && (
            <div className="ahora-chips" role="group" aria-label="Documento activo">
              {activos.map((d) => (
                <button key={d.id} className="chip" aria-pressed={actual?.id === d.id} onClick={() => setDocSel(d.id)}>
                  {d.titulo}
                </button>
              ))}
            </div>
          )}
          {vista === "doc" && actual && (
            <button className="boton-texto" onClick={() => marcar(actual, false)} title="Deja de salir en «Ahora»">
              Quitar de activos
            </button>
          )}
        </div>
      )}

      <div className="ahora-contenido">
        {!codigo && (
          <div className="vacio-apuntes">
            <p>{auto.motivo}. Elige una asignatura arriba para ver sus apuntes.</p>
          </div>
        )}

        {codigo && vista === "notas" && <BlocNotas key={codigo} asignatura={codigo} correo={correo} />}

        {codigo && vista === "lienzo" && (
          <LienzoAsignatura key={codigo} asignatura={codigo} correo={correo} docs={docs} recargar={recargar} setError={setError} enfocado={enfocado} alEnfocar={alEnfocar} actualizarDoc={actualizarDoc} saltoDe={saltoDe} />
        )}

        {codigo && vista === "doc" && actual && (
          <VisorApuntes
            key={actual.id}
            doc={actual}
            correo={correo}
            incrustado
            enfocado={enfocado}
            alEnfocar={alEnfocar}
            alActualizarDoc={actualizarDoc}
            salto={saltoDe(actual)}
          />
        )}

        {codigo && vista === "doc" && !actual && (
          <div className="vacio-apuntes ahora-elegir">
            <p>
              <strong>No hay ningún documento activo de {nombreCorto(codigo)}.</strong>
              <br />
              Marca el que estáis dando en clase y aparecerá aquí (también a tu pareja).
            </p>
            {deLaAsignatura.length ? (
              <ul className="lista-marcar">
                {deLaAsignatura.map((d) => (
                  <li key={d.id}>
                    <span>{d.titulo}</span>
                    <button className="boton" onClick={() => marcar(d, true)}>
                      Marcar como activo
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aviso">
                Esta carpeta está vacía. Sube el PDF desde <strong>Carpetas</strong>.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

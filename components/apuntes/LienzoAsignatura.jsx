import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import VisorApuntes from "../VisorApuntes";
import { nombreCorto } from "./util";

/* =====================================================================
   Lienzos de una asignatura en «Ahora» (cuadernos en blanco; puede haber
   varios, uno por tema). Si no hay ninguno, se crea el general.
   ===================================================================== */

export default function LienzoAsignatura({ asignatura, correo, docs, recargar, setError, enfocado, alEnfocar, actualizarDoc, saltoDe }) {
  const suyos = docs.filter((d) => d.es_lienzo && d.asignatura === asignatura); // el más reciente primero
  const [elegido, setElegido] = useState(null);
  const existente = suyos.find((d) => d.id === elegido) || suyos[0];
  const creando = useRef(false);

  useEffect(() => {
    if (existente || creando.current) return;
    creando.current = true;
    (async () => {
      const { error } = await supabase.from("documentos").insert({
        titulo: `Lienzo · ${nombreCorto(asignatura)}`,
        tipo: "cuaderno",
        paginas: 1,
        asignatura,
        es_lienzo: true,
        subido_por: correo,
      });
      if (error) setError(error.message);
      await recargar();
      creando.current = false;
    })();
  }, [existente, asignatura, correo, recargar, setError]);

  if (!existente) return <p className="aviso panel-vacio">Preparando el lienzo…</p>;
  return (
    <div className="lienzos-asignatura">
      {suyos.length > 1 && (
        <div className="ahora-chips lienzos-chips" role="group" aria-label="Lienzo">
          {suyos.map((d) => (
            <button key={d.id} className="chip" aria-pressed={existente.id === d.id} onClick={() => setElegido(d.id)}>
              {d.titulo}
            </button>
          ))}
        </div>
      )}
      <VisorApuntes
        key={existente.id}
        doc={existente}
        correo={correo}
        incrustado
        enfocado={enfocado}
        alEnfocar={alEnfocar}
        alActualizarDoc={actualizarDoc}
        salto={saltoDe(existente)}
      />
    </div>
  );
}

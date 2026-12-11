import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { escribirRespaldo } from "./almacenLocal";

export function useDebounceGuardado(documentoId, correo) {
  const pendientes = useRef(new Map()); // pagina → datos
  const enVuelo = useRef(new Map()); // lo que se está enviando ahora mismo
  const temporizador = useRef(null);
  const enCurso = useRef(null); // promesa del envío en marcha: nunca hay dos a la vez
  const [estado, setEstado] = useState("guardado"); // guardado | pendiente | guardando | error

  const respaldar = useCallback(() => {
    escribirRespaldo(documentoId, new Map([...enVuelo.current, ...pendientes.current]));
  }, [documentoId]);

  const vaciarRef = useRef(null);

  const enviar = useCallback(async () => {
    enVuelo.current = new Map(pendientes.current);
    pendientes.current.clear();
    const filas = [...enVuelo.current.entries()].map(([pagina, d]) => ({
      documento_id: documentoId,
      autor: correo,
      pagina,
      trazos: d.trazos,
      textos: d.textos,
      actualizado_en: new Date().toISOString(),
    }));
    setEstado("guardando");
    const { error } = await supabase
      .from("anotaciones")
      .upsert(filas, { onConflict: "documento_id,autor,pagina" });
    if (error) {
      // se vuelven a poner en cola (sin pisar cambios más nuevos) y se reintenta
      enVuelo.current.forEach((d, pagina) => {
        if (!pendientes.current.has(pagina)) pendientes.current.set(pagina, d);
      });
      enVuelo.current = new Map();
      respaldar();
      setEstado("error");
      clearTimeout(temporizador.current);
      temporizador.current = setTimeout(() => vaciarRef.current(), 5000);
      return;
    }
    enVuelo.current = new Map();
    respaldar();
    setEstado(pendientes.current.size ? "pendiente" : "guardado");
  }, [documentoId, correo, respaldar]);

  // Los envíos van en fila: si uno sale mientras otro sigue en vuelo, Supabase puede
  // recibirlos al revés y quedarse con la versión vieja de la página (trazos perdidos).
  const vaciar = useCallback(() => {
    if (enCurso.current) return enCurso.current.then(() => vaciarRef.current());
    if (pendientes.current.size === 0) return Promise.resolve();
    enCurso.current = enviar().finally(() => {
      enCurso.current = null;
    });
    return enCurso.current;
  }, [enviar]);
  vaciarRef.current = vaciar;

  const programar = useCallback(
    (pagina, datos) => {
      pendientes.current.set(pagina, datos);
      respaldar(); // se escribe en el dispositivo al instante
      setEstado("pendiente");
      clearTimeout(temporizador.current);
      temporizador.current = setTimeout(vaciar, 700);
    },
    [vaciar, respaldar]
  );

  // Un cambio llegado desde el otro dispositivo sustituye lo que tuviera pendiente esa página
  const sustituirPendiente = useCallback(
    (pagina, datos) => {
      if (pendientes.current.has(pagina)) {
        pendientes.current.set(pagina, datos);
        respaldar();
      }
    },
    [respaldar]
  );

  const hayPendientes = useCallback(
    () => pendientes.current.size > 0 || enVuelo.current.size > 0,
    []
  );

  useEffect(() => {
    // En el iPad, cambiar de app o cerrar Safari dispara "hidden": se envía en ese momento.
    const alOcultar = () => document.visibilityState === "hidden" && vaciar();
    const avisar = (e) => {
      if (pendientes.current.size) {
        vaciar();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    document.addEventListener("visibilitychange", alOcultar);
    window.addEventListener("pagehide", vaciar);
    window.addEventListener("beforeunload", avisar);
    return () => {
      document.removeEventListener("visibilitychange", alOcultar);
      window.removeEventListener("pagehide", vaciar);
      window.removeEventListener("beforeunload", avisar);
      clearTimeout(temporizador.current);
      vaciar();
    };
  }, [vaciar]);

  return { estado, programar, vaciar, sustituirPendiente, hayPendientes };
}

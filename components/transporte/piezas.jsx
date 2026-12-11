import { BotonAviso } from "./avisos";

/* ---------- Piezas de presentación ---------- */

export function textoMinutos(l) {
  if (l.masDe20) return "+20 min";
  if (l.minutos === 0) return "llegando";
  return `${l.minutos} min`;
}

export function ParadaEMT({ p, avisos }) {
  return (
    <section className="bloque tr-tarjeta">
      <div className="bloque-cabecera">
        <h2>{p.etiqueta}</h2>
        <span className="aviso">
          Parada {p.parada}
          {p.nombreParada ? ` · ${p.nombreParada}` : ""}
        </span>
      </div>
      {p.error && <p className="fallo">{p.error}</p>}
      {!p.error && p.llegadas.length === 0 && <p className="aviso">Sin llegadas previstas ahora mismo.</p>}
      {p.llegadas.length > 0 && (
        <ul className="tr-lista">
          {p.llegadas.slice(0, 6).map((l, i) => {
            const pendiente = avisos?.pendientes.find(
              (a) => a.tipo === "emt" && a.parada === String(p.parada) && l.bus && a.viaje === l.bus
            );
            return (
              <li key={i} className="tr-fila">
                <span className="tr-linea">{l.linea}</span>
                <span className="tr-destino">{l.destino}</span>
                <strong className="tr-min">{textoMinutos(l)}</strong>
                {avisos && !l.masDe20 && l.minutos > 0 && (
                  <BotonAviso
                    pendiente={pendiente}
                    alCancelar={avisos.cancelar}
                    alAvisar={() =>
                      avisos.avisar({
                        tipo: "emt",
                        etiqueta: `${p.etiqueta} (${l.destino})`,
                        parada: String(p.parada),
                        linea: l.linea,
                        viaje: l.bus,
                        sale: new Date(Date.now() + l.segundos * 1000).toISOString(),
                      })
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Tren({ t, trayecto, avisos }) {
  const pendiente = avisos?.pendientes.find((a) => a.tipo === "cercanias" && a.viaje === t.viaje);
  return (
    <li className={`tr-fila${t.cancelado ? " tr-cancelado" : ""}`}>
      <span className="tr-linea">{t.linea}</span>
      <span className="tr-destino">
        {t.sale}
        {t.retrasoMin > 0 && !t.cancelado && <span className="tr-retraso"> +{t.retrasoMin} min</span>}
        <span className="aviso"> · llega {t.llega}</span>
      </span>
      <strong className="tr-min">{t.cancelado ? "Cancelado" : t.minutos === 0 ? "saliendo" : `${t.minutos} min`}</strong>
      {avisos && !t.cancelado && t.minutos > 0 && t.saleMs && (
        <BotonAviso
          pendiente={pendiente}
          alCancelar={avisos.cancelar}
          alAvisar={() =>
            avisos.avisar({
              tipo: "cercanias",
              etiqueta: `${trayecto.etiqueta} de las ${t.sale}`,
              parada: trayecto.origen.codigo,
              linea: t.linea,
              viaje: t.viaje,
              sale: new Date(t.saleMs).toISOString(),
            })
          }
        />
      )}
    </li>
  );
}

const MENSAJE_HORARIO = {
  sin_cargar: "El horario de Cercanías aún no está cargado. Se carga cada noche o al guardar el trayecto.",
  sin_trenes: "No hay trenes programados entre estas estaciones en las próximas horas.",
  sin_estaciones: "Faltan las estaciones de origen y destino. Edita el trayecto.",
};

export function TrayectoCercanias({ t, avisos }) {
  return (
    <section className="bloque tr-tarjeta">
      <div className="bloque-cabecera">
        <h2>{t.etiqueta}</h2>
        <span className="aviso">
          {t.origen?.nombre} → {t.destino?.nombre}
        </span>
      </div>
      {t.aviso && <p className="aviso">{t.aviso}</p>}

      {t.errorIncidencias && <p className="fallo">Incidencias: {t.errorIncidencias}</p>}
      {t.incidencias?.length > 0 ? (
        <ul className="tr-incidencias">
          {t.incidencias.map((i) => (
            <li key={i.id}>{i.texto}</li>
          ))}
        </ul>
      ) : (
        t.incidencias && <p className="aviso">Sin incidencias en la {t.linea}.</p>
      )}

      {t.trenes.length > 0 && (
        <ul className="tr-lista">
          {t.trenes.map((x) => (
            <Tren key={`${x.viaje}-${x.sale}`} t={x} trayecto={t} avisos={avisos} />
          ))}
        </ul>
      )}
      {t.trenes.length === 0 && MENSAJE_HORARIO[t.estadoHorario] && (
        <p className="aviso">{MENSAJE_HORARIO[t.estadoHorario]}</p>
      )}
      {t.errorTiempoReal && (
        <p className="aviso">Sin tiempo real de Renfe ({t.errorTiempoReal}); horas programadas.</p>
      )}
    </section>
  );
}

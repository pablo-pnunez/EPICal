import { ExternalLink, Map as MapIcon } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { getGisIndex, getGisPlan, useAsync } from "../lib/api";
import { gisViewerUrl, planHref, roomPlace } from "../lib/gis";
import type { Room, RoomCatalog } from "../types";
import { FloorPlan, PlanCredit, type PlanRoom } from "./FloorPlan";
import { Loading } from "./Status";

/** «Dónde está» en la ficha de un aula: su planta con el aula señalada y enlaces al plano de libres y al GIS. */
export function RoomLocation({ room, catalog }: { room: Room; catalog: RoomCatalog }) {
  const index = useAsync(getGisIndex, []);
  const info = room.gis;
  const plan = useAsync(() => (info ? getGisPlan(info.building, info.floor) : Promise.resolve(null)), [info?.building, info?.floor]);
  const rooms = useMemo(() => new Map<string, PlanRoom>(catalog.rooms.map((r) => [r.key, { title: r.name }])), [catalog]);
  if (!info || !index.data) return null;
  const current = plan.data && plan.data.building === info.building && plan.data.floor === info.floor ? plan.data : null;

  return (
    <section className="panel room-location" id="plano">
      <div className="room-location__head">
        <h2>Dónde está</h2>
        <p className="muted">{[room.building?.name, roomPlace(room)].filter(Boolean).join(" · ")}</p>
        <div className="room-location__links">
          <Link to={planHref(info.building, info.floor)}>
            <MapIcon size={15} aria-hidden /> Aulas libres en esta planta
          </Link>
          <a href={gisViewerUrl(index.data, info.code)} target="_blank" rel="noreferrer" title="Abre el visor del GIS; tarda unos segundos en cargar">
            <ExternalLink size={15} aria-hidden /> Ver en el GIS
          </a>
        </div>
      </div>
      {current ? (
        <>
          <FloorPlan plan={current} rooms={rooms} highlight={room.key} label={`Plano con la situación de ${room.name}`} />
          <PlanCredit baseUrl={index.data.baseUrl} />
        </>
      ) : plan.loading ? (
        <Loading label="Cargando plano…" />
      ) : (
        <p className="muted">No se pudo cargar el plano de esta planta.</p>
      )}
    </section>
  );
}

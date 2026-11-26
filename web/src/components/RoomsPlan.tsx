import { useMemo } from "react";
import { Link } from "react-router-dom";
import { getGisPlan, useAsync } from "../lib/api";
import { floorName } from "../lib/gis";
import { roomHref } from "../lib/rooms";
import type { GisBuilding, GisIndex, Room } from "../types";
import { FloorPlan, PlanCredit, type PlanRoom, type PlanState } from "./FloorPlan";
import { Loading } from "./Status";

export interface PlanRow {
  room: Room;
  state: PlanState;
  detail: string;
  /** Libre solo según los horarios, habiendo datos de Nexus para otras aulas: puede tener una reserva. */
  unconfirmed: boolean;
}

interface Props {
  index: GisIndex;
  building: GisBuilding;
  /** Planta pedida en la URL; si no vale, se muestra la primera con aulas. */
  floor: string;
  onFloor: (floor: string) => void;
  /** Todas las aulas del catálogo (para poder pulsar también las que quedan fuera de los filtros). */
  rooms: Room[];
  /** Aulas del edificio que cumplen los filtros, con su estado en la franja elegida. */
  rows: PlanRow[];
  onlyFree: boolean;
  monday: string;
  stateLabel: Record<PlanState, string>;
}

const STATES: PlanState[] = ["free", "partial", "busy", "closed"];

/** Vista de plano de /aulas: una planta con sus aulas coloreadas según estén libres en la franja elegida. */
export function RoomsPlan({ index, building, floor, onFloor, rooms, rows, onlyFree, monday, stateLabel }: Props) {
  // Solo las plantas con alguna aula: las de despachos y las cubiertas no aportan nada aquí.
  const floors = useMemo(() => {
    const used = new Set(rooms.filter((r) => r.gis?.building === building.code).map((r) => r.gis!.floor));
    return building.floors.filter((f) => used.has(f));
  }, [rooms, building]);
  const selected = floors.includes(floor) ? floor : floors[0];
  const plan = useAsync(() => (selected ? getGisPlan(building.code, selected) : Promise.resolve(null)), [building.code, selected]);
  const current = plan.data && plan.data.building === building.code && plan.data.floor === selected ? plan.data : null;

  const planRooms = useMemo(() => {
    const byKey = new Map(rows.map((r) => [r.room.key, r]));
    return new Map<string, PlanRoom>(
      rooms.map((room) => {
        const row = byKey.get(room.key);
        // Sin ninguna fila (domingo) no hay datos: solo el nombre.
        if (!row || (onlyFree && row.state !== "free")) return [room.key, { title: `${room.name}${row ? ` · ${stateLabel[row.state]}` : rows.length ? " · fuera de los filtros" : ""}` }];
        return [room.key, { state: row.state, unconfirmed: row.unconfirmed, title: [room.name, stateLabel[row.state], row.detail].filter(Boolean).join(" · ") }];
      })
    );
  }, [rooms, rows, onlyFree, stateLabel]);

  const unplaced = rows.filter((r) => !r.room.gis && (!onlyFree || r.state === "free"));

  if (!selected) return <p className="muted">No hay ningún aula situada en los planos de este edificio.</p>;

  return (
    <div className="rooms-plan">
      <div className="rooms-plan__bar">
        <div className="rooms-plan__floors" role="group" aria-label="Planta">
          {floors.map((f) => {
            const free = rows.filter((r) => r.room.gis?.floor === f && r.state === "free").length;
            return (
              <button key={f} type="button" className="rooms-plan__floor" aria-pressed={f === selected} onClick={() => onFloor(f)}>
                {floorName(f)}
                {rows.length > 0 && <small>{free} {free === 1 ? "libre" : "libres"}</small>}
              </button>
            );
          })}
        </div>
        <ul className="rooms-plan__legend">
          {STATES.map((s) => (
            <li key={s}>
              <span className={`rooms-plan__swatch rooms-plan__swatch--${s}`} aria-hidden /> {stateLabel[s]}
            </li>
          ))}
          {rows.some((r) => r.unconfirmed) && (
            <li>
              <span className="rooms-plan__swatch rooms-plan__swatch--unconfirmed" aria-hidden /> Libre sin confirmar
            </li>
          )}
        </ul>
      </div>

      {current ? (
        <FloorPlan plan={current} rooms={planRooms} monday={monday} label={`${building.name}, ${floorName(selected)}`} />
      ) : plan.loading ? (
        <Loading label="Cargando plano…" />
      ) : (
        <p className="muted">No se pudo cargar el plano de esta planta.</p>
      )}

      {unplaced.length > 0 && (
        <p className="muted rooms-plan__unplaced">
          Sin situar en el plano:{" "}
          {unplaced.map((r, i) => (
            <span key={r.room.key}>
              {i > 0 && ", "}
              <Link to={roomHref(r.room.key, monday)}>{r.room.name}</Link> ({stateLabel[r.state].toLowerCase()})
            </span>
          ))}
        </p>
      )}
      <PlanCredit baseUrl={index.baseUrl} />
    </div>
  );
}

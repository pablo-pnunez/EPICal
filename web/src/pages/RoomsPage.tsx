import { List, Map as MapIcon } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RoomsPlan } from "../components/RoomsPlan";
import { ErrorBox, Loading } from "../components/Status";
import { getAcademicCalendar, getGisIndex, getRoomPdfOccupancy, getRoomWeek, getRooms, useAsync } from "../lib/api";
import { DEFAULT_HOURS, formatMinutes, freeRuns, isDateKey, madridMinutes, mondayOf, overlapping,roomHref, roomSummary, roomWeekOccupancy, sourceNote, todayKey, weekdayOf, type BusySlot, type WeekOccupancy } from "../lib/rooms";
import type { Room, RoomType } from "../types";

const TYPE_LABEL: Record<RoomType, string> = { teoria: "Teoría", laboratorio: "Ordenadores", otro: "Otros espacios" };
const TYPE_ORDER: RoomType[] = ["teoria", "laboratorio", "otro"];
const BUILDING_ORDER = ["AN", "AS", "DE", "DO", "EP"];
const OTHER = "Otros";
const OTHER_NAME = "Otros espacios y laboratorios de departamento";
const HOURS = Array.from({ length: 14 }, (_, i) => i + 8); // 08..21

const DATE_FMT = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function hourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

type State = "free" | "partial" | "busy" | "closed";

interface Row {
  room: Room;
  occ: WeekOccupancy;
  /** Franjas no libres de ese día (para la línea de tiempo). */
  day: BusySlot[];
  state: State;
  detail: string;
}

const STATE_LABEL: Record<State, string> = { free: "Libre", partial: "En parte", busy: "Ocupada", closed: "No lectivo" };

/**
 * /aulas: una fila por aula con su ocupación del día como línea de tiempo (coloreada por tipo de aula) y su estado en
 * la franja elegida. Los filtros viven en la URL (enlaces compartibles); la leyenda de tipos sirve también de filtro.
 * Con los planos del GIS publicados, `?vista=plano` muestra lo mismo sobre la planta de un edificio.
 */
export function RoomsPage() {
  const [sp, setSp] = useSearchParams();
  const catalog = useAsync(getRooms, []);
  const pdf = useAsync(getRoomPdfOccupancy, []);
  const calendar = useAsync(getAcademicCalendar, []);

  const date = isDateKey(sp.get("f")) ? sp.get("f")! : todayKey();
  // Reloj: avanza solo mientras se mira el día de hoy.
  const isToday = date === todayKey();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!isToday) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, [isToday]);
  const nowMin = madridMinutes(now);
  // Sin franja en la URL se mira la hora en curso (a las 13:48, de 13 a 14), dentro de las que ofrecen los selectores.
  const from = Math.min(20, Math.max(8, Number(sp.get("d")) || Math.floor(nowMin / 60)));
  const to = Math.min(21, Math.max(from + 1, Number(sp.get("h")) || from + 1));
  const gis = useAsync(getGisIndex, []);
  // La vista de plano enseña siempre un edificio: el del filtro si tiene planos y, si no, la Politécnica.
  const planBuildings = gis.data?.buildings ?? [];
  const planBuilding = sp.get("vista") === "plano" ? (planBuildings.find((b) => b.code === sp.get("e")) ?? planBuildings.find((b) => b.code === "EP") ?? planBuildings[0]) : undefined;
  const building = planBuilding?.code ?? sp.get("e") ?? "";
  const type = TYPE_ORDER.includes(sp.get("t") as RoomType) ? (sp.get("t") as RoomType) : "";
  const minSeats = Math.max(0, Number(sp.get("p")) || 0);
  const onlyFree = sp.get("libres") === "1";

  const set = (changes: Record<string, string | null>) =>
    setSp(
      (prev) => {
        const p = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null || v === "") p.delete(k);
          else p.set(k, v);
        }
        return p;
      },
      { replace: true }
    );

  useEffect(() => {
    const prev = document.title;
    document.title = "Aulas · EPIcal";
    return () => {
      document.title = prev;
    };
  }, []);

  const monday = mondayOf(date);
  const day = weekdayOf(date);
  const hasWeek = !!catalog.data?.weeks[monday];
  const week = useAsync(() => (hasWeek ? getRoomWeek(monday) : Promise.resolve(null)), [monday, hasWeek]);

  const buildings = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of catalog.data?.rooms ?? []) if (r.building) map.set(r.building.code, r.building.name);
    return BUILDING_ORDER.filter((c) => map.has(c)).map((c) => [c, map.get(c)!] as const);
  }, [catalog.data]);

  const rows = useMemo<Row[]>(() => {
    if (!catalog.data || week.loading || day > 5) return [];
    return catalog.data.rooms
      .filter((r) => (!building || (building === OTHER ? !r.building : r.building?.code === building)) && (!type || r.type === type) && (minSeats === 0 || (r.seats ?? 0) >= minSeats))
      .map((room) => {
        const occ = roomWeekOccupancy(room, monday, week.data, pdf.data, calendar.data);
        const daySlots = occ.slots.filter((s) => s.day === day);
        const hits = overlapping(occ, day, from * 60, to * 60);
        const busy = hits.filter((s) => s.status === "ocupado");
        let state: State;
        let detail = "";
        if (hits.length === 0) state = "free";
        else if (hits.every((s) => s.status === "no_lectivo")) state = "closed";
        else {
          const runs = freeRuns(occ, day, from, to);
          state = runs.length ? "partial" : "busy";
          detail = runs.length ? `libre ${runs.map(([a, b]) => `${hourLabel(a)}–${hourLabel(b)}`).join(", ")}` : [...new Set(busy.map((s) => s.activity))].join(" · ");
        }
        if (state === "free" && occ.source === "pdf" && week.data) detail = "sin Nexus: solo clases de los horarios";
        return { room, occ, day: daySlots, state, detail };
      });
  }, [catalog.data, week.loading, week.data, pdf.data, calendar.data, building, type, minSeats, monday, day, from, to]);

  // Escala común de la línea de tiempo: la rejilla de Nexus (09-20) ampliada si alguna clase se sale.
  const [winStart, winEnd] = useMemo(() => {
    let a = week.data?.hours[0] ?? DEFAULT_HOURS[0];
    let b = week.data?.hours[1] ?? DEFAULT_HOURS[1];
    for (const r of rows) for (const s of r.day) if (s.status === "ocupado") {
      a = Math.min(a, s.start);
      b = Math.max(b, s.end);
    }
    return [Math.floor(a / 60) * 60, Math.ceil(b / 60) * 60];
  }, [rows, week.data]);
  const pct = (min: number) => `${((Math.min(winEnd, Math.max(winStart, min)) - winStart) / (winEnd - winStart)) * 100}%`;
  const ticks: number[] = [];
  for (let m = winStart; m <= winEnd; m += 120) ticks.push(m);

  // Indicador de la hora actual: solo cuando se mira el día de hoy.
  const showNow = isToday && nowMin >= winStart && nowMin <= winEnd;

  if (catalog.loading) return <Loading label="Cargando aulas…" />;
  if (!catalog.data) return <ErrorBox>Todavía no hay datos de aulas. Se generan en la próxima actualización del servidor.</ErrorBox>;

  const freeCount = (list: Row[]) => list.filter((r) => r.state === "free").length;
  const shown = onlyFree ? rows.filter((r) => r.state === "free") : rows;
  const groups = [...BUILDING_ORDER, OTHER]
    .map((code) => {
      const all = rows
        .filter((r) => (r.room.building?.code ?? OTHER) === code)
        .sort((a, b) => TYPE_ORDER.indexOf(a.room.type) - TYPE_ORDER.indexOf(b.room.type) || a.room.name.localeCompare(b.room.name, "es", { numeric: true }));
      return { code, name: code === OTHER ? OTHER_NAME : (buildings.find(([c]) => c === code)?.[1] ?? code), all, rows: onlyFree ? all.filter((r) => r.state === "free") : all };
    })
    .filter((g) => g.rows.length > 0);

  const timeline = (r: Row) =>
    r.day.length === 0 ? "Sin reservas ese día" : r.day.map((s) => `${formatMinutes(s.start)}–${formatMinutes(s.end)} ${s.activity ?? "no lectivo"}`).join("; ");

  return (
    <div className="rooms">
      <nav className="crumbs" aria-label="Ruta">
        <Link to="/">Inicio</Link>
      </nav>
      <div className="rooms__head">
        <h1>Aulas</h1>
        <p className="muted">{week.data ? sourceNote({ source: "nexus", fetchedAt: week.data.fetchedAt }) : sourceNote({ source: "pdf", fetchedAt: null })}</p>
      </div>

      <form className="rooms-filters" aria-label="Filtros" onSubmit={(e) => e.preventDefault()}>
        {planBuildings.length > 0 && (
          <div className="rooms-view" role="group" aria-label="Vista">
            <button type="button" aria-pressed={!planBuilding} onClick={() => set({ vista: null, planta: null })}>
              <List size={15} aria-hidden /> Lista
            </button>
            <button type="button" aria-pressed={!!planBuilding} onClick={() => set({ vista: "plano" })}>
              <MapIcon size={15} aria-hidden /> Plano
            </button>
          </div>
        )}
        <input aria-label="Día" type="date" value={date} onChange={(e) => set({ f: isDateKey(e.target.value) ? e.target.value : null })} />
        <div className="rooms-filters__range" role="group" aria-label="Franja">
          <select aria-label="Desde" value={from} onChange={(e) => set({ d: e.target.value, h: Number(e.target.value) >= to ? String(Number(e.target.value) + 1) : String(to) })}>
            {HOURS.slice(0, -1).map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
          <span className="muted">–</span>
          {/* Al elegir el final se fija también el inicio: si no, seguiría moviéndose con el reloj. */}
          <select aria-label="Hasta" value={to} onChange={(e) => set({ d: String(from), h: e.target.value })}>
            {HOURS.filter((h) => h > from).map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
        </div>
        <select aria-label="Edificio" value={building} onChange={(e) => set({ e: e.target.value, planta: null })}>
          {!planBuilding && <option value="">Todos los edificios</option>}
          {(planBuilding ? planBuildings.map((b) => [b.code, b.name] as const) : buildings).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
          {!planBuilding && <option value={OTHER}>Otros</option>}
        </select>
        <input aria-label="Plazas mínimas" className="rooms-filters__seats" type="text" inputMode="numeric" value={minSeats || ""} placeholder="Plazas mín." onChange={(e) => set({ p: e.target.value.replace(/\D/g, "") })} />
        <label className="check">
          <input type="checkbox" checked={onlyFree} onChange={(e) => set({ libres: e.target.checked ? "1" : null })} /> Solo las libres
        </label>
        <div className="rooms-legend" role="group" aria-label="Tipo de aula">
          {TYPE_ORDER.map((t) => (
            <button key={t} type="button" className={`rooms-legend__item ${type && type !== t ? "rooms-legend__item--off" : ""}`} aria-pressed={type === t} title={type === t ? "Mostrar todos los tipos" : `Mostrar solo: ${TYPE_LABEL[t]}`} onClick={() => set({ t: type === t ? null : t })}>
              <span className={`rooms-swatch rooms-swatch--bar room-type--${t}`} aria-hidden /> {TYPE_LABEL[t]}
            </button>
          ))}
        </div>
      </form>

      {week.loading ? (
        <Loading label="Consultando ocupación…" />
      ) : day > 5 && !planBuilding ? (
        <p className="muted rooms-summary">Ese día es domingo: no hay datos de ocupación.</p>
      ) : (
        <>
          <p className="muted rooms-summary">
            {day > 5 ? (
              "Ese día es domingo: no hay datos de ocupación."
            ) : (
              <>
                <strong>{onlyFree ? `${shown.length} ${shown.length === 1 ? "aula libre" : "aulas libres"}` : `${freeCount(rows)} de ${rows.length} aulas libres`}</strong>
                {planBuilding && ` en ${planBuilding.name}`} el {DATE_FMT.format(new Date(`${date}T00:00:00Z`))} de {hourLabel(from)} a {hourLabel(to)}
              </>
            )}
          </p>

          {planBuilding && gis.data ? (
            <RoomsPlan
              index={gis.data}
              building={planBuilding}
              floor={sp.get("planta") ?? ""}
              onFloor={(f) => set({ planta: f })}
              rooms={catalog.data.rooms}
              rows={rows.map((r) => ({ room: r.room, state: r.state, detail: r.detail, unconfirmed: r.state === "free" && r.occ.source === "pdf" && !!week.data }))}
              onlyFree={onlyFree}
              monday={monday}
              stateLabel={STATE_LABEL}
            />
          ) : groups.length === 0 ? (
            <p className="muted">Ningún aula cumple esos filtros.</p>
          ) : (
            <div className="rooms-table">
              <div className="rooms-table__inner" style={{ "--range-left": pct(from * 60), "--range-width": `calc(${pct(to * 60)} - ${pct(from * 60)})`, "--now-left": pct(nowMin) } as CSSProperties}>
                <div className="rooms-row rooms-row--scale" aria-hidden>
                  <span />
                  <span className="rooms-row__seats">Plazas</span>
                  <span className="rooms-scale">
                    {ticks.map((m, i) => (
                      <span key={m} className="rooms-scale__tick" style={{ left: pct(m), transform: i === 0 ? "none" : m === winEnd ? "translateX(-100%)" : "translateX(-50%)" }}>
                        {m / 60}
                      </span>
                    ))}
                    {showNow && <span className="rooms-scale__now">Ahora {formatMinutes(nowMin)}</span>}
                  </span>
                  <span />
                </div>
                {showNow && (
                  <div className="rooms-row rooms-row--overlay" aria-hidden>
                    <span />
                    <span className="rooms-row__seats" />
                    <span className="rooms-now">
                      <span className="rooms-now__line" />
                    </span>
                    <span />
                  </div>
                )}

                {groups.map((g) => (
                  <section key={g.code} aria-label={g.name}>
                    <h2 className="rooms-group">
                      <span>{g.name}</span>
                      <span className="rooms-group__count">
                        {freeCount(g.all)} de {g.all.length} libres
                      </span>
                    </h2>
                    {g.rows.map((r) => {
                      const summary = roomSummary(r.room);
                      return (
                        <div key={r.room.key} className="rooms-row">
                          <Link to={roomHref(r.room.key, monday)} className="rooms-row__name" title={`${TYPE_LABEL[r.room.type]}${summary ? ` · ${summary}` : ""}${r.room.nexus ? "" : " · no está en Nexus"}`}>
                            <span className={`rooms-swatch room-type--${r.room.type}`} aria-hidden />
                            {r.room.name}
                          </Link>
                          <span className={`rooms-row__seats ${r.room.seatsFromGis ? "rooms-row__seats--gis" : ""}`} title={r.room.seatsFromGis ? "Según el GIS" : undefined}>
                            {r.room.seats ?? "—"}
                          </span>
                          <span className={`rooms-line room-type--${r.room.type}`} role="img" aria-label={timeline(r)}>
                            {r.day.map((s, i) => (
                              <span
                                key={i}
                                className={`rooms-line__bar ${s.status === "no_lectivo" ? "rooms-line__bar--closed" : ""}`}
                                style={{ left: `calc(${pct(s.start)} + 1px)`, width: `calc(${pct(s.end)} - ${pct(s.start)} - 2px)` }}
                                title={`${formatMinutes(Math.max(s.start, winStart))}–${formatMinutes(Math.min(s.end, winEnd))} · ${s.activity ?? "No lectivo"}`}
                              />
                            ))}
                            <span className="rooms-line__range" />
                          </span>
                          <span className="rooms-row__state" title={r.detail || undefined}>
                            <strong className={`rooms-state rooms-state--${r.state}`}>{STATE_LABEL[r.state]}</strong>
                            {r.detail && <span className="muted"> · {r.detail}</span>}
                          </span>
                        </div>
                      );
                    })}
                  </section>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

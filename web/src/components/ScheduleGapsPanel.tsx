import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getAcademicCalendar, getRoomPdfOccupancy, getRoomWeek, getRooms, useAsync } from "../lib/api";
import { findRoom, freeRuns, mondayOf, roomHref, roomSummary, roomWeekOccupancy, type WeekOccupancy } from "../lib/rooms";
import { DAY_LABELS, type GapSlot, type ScheduleGapsResult } from "../lib/scheduleGaps";
import type { Room, RoomWeek, ScheduleRow } from "../types";

const MONTH_LABEL_FMT = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", month: "long", year: "numeric" });

function formatHour(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

/** "2026-09-27" -> "27" — dentro de una sección ya encabezada por el mes, repetir "de septiembre" en cada tarjeta sería ruido. */
function dayOfMonth(date: string): string {
  return String(Number(date.slice(8, 10)));
}

/** "2026-09" -> "Septiembre 2026". */
function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const label = MONTH_LABEL_FMT.format(new Date(Date.UTC(y!, m! - 1, 1)));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Agrupa los huecos por mes ("YYYY-MM", clave de `slot.date`) preservando el orden cronológico en el que ya vienen. */
function groupByMonth(slots: GapSlot[]): [string, GapSlot[]][] {
  const map = new Map<string, GapSlot[]>();
  for (const slot of slots) {
    const key = slot.date.slice(0, 7);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(slot);
  }
  return Array.from(map.entries());
}

interface SubjectOption {
  acronym: string;
  name: string;
}

interface Props {
  result: ScheduleGapsResult;
  /** Todas las clases del horario: de ellas salen las aulas habituales de cada asignatura. */
  rows: ScheduleRow[];
  subjects: SubjectOption[];
}

/** Aulas en las que una asignatura da clase según el horario, de la más usada a la menos. */
function usualRooms(rows: ScheduleRow[], subject: string, find: (name: string) => Room | null): Room[] {
  const hours = new Map<Room, number>();
  for (const r of rows) {
    if (r.subject !== subject) continue;
    const room = find(r.room);
    if (room) hours.set(room, (hours.get(room) ?? 0) + (r.hourEnd - r.hourStart) * r.weeks.length);
  }
  return [...hours.entries()].sort((a, b) => b[1] - a[1]).map(([room]) => room);
}

/**
 * Huecos concretos (fecha + hora) del calendario combinado (ver lib/scheduleGaps.ts), agrupados por mes y con
 * una columna por día de la semana dentro de cada mes — candidatos para mover una clase sin chocar con ninguna
 * otra asignatura/grupo del curso. Al elegir una asignatura, cada hueco dice además cuáles de sus aulas
 * habituales están libres en ese momento (lib/rooms.ts: reservas de Nexus o, si no hay, clases de los PDF).
 */
export function ScheduleGapsPanel({ result, rows, subjects }: Props) {
  const { windowStart, windowEnd, weekdays, slots } = result;
  const months = groupByMonth(slots);

  const [subject, setSubject] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const catalog = useAsync(getRooms, []);
  const active = !!subject && !!catalog.data;
  const pdf = useAsync(() => (active ? getRoomPdfOccupancy() : Promise.resolve(null)), [active]);
  const calendar = useAsync(() => (active ? getAcademicCalendar() : Promise.resolve(null)), [active]);

  const rooms = useMemo(() => (active ? usualRooms(rows, subject, (name) => findRoom(catalog.data, name)) : []), [active, rows, subject, catalog.data]);
  const shownRooms = rooms.filter((r) => !hidden.has(r.key));

  // Solo se piden las semanas con instantánea de Nexus que tengan algún hueco.
  const mondays = useMemo(() => (active ? [...new Set(slots.map((s) => mondayOf(s.date)))].filter((m) => catalog.data!.weeks[m]) : []), [active, slots, catalog.data]);
  const weeks = useAsync(async () => new Map<string, RoomWeek | null>(await Promise.all(mondays.map(async (m) => [m, await getRoomWeek(m)] as const))), [mondays.join(",")]);

  const occupancy = useMemo(() => {
    const cache = new Map<string, WeekOccupancy>();
    return (room: Room, monday: string): WeekOccupancy => {
      const key = `${room.key}|${monday}`;
      let occ = cache.get(key);
      if (!occ) {
        occ = roomWeekOccupancy(room, monday, weeks.data?.get(monday) ?? null, pdf.data, calendar.data);
        cache.set(key, occ);
      }
      return occ;
    };
  }, [weeks.data, pdf.data, calendar.data]);

  const ready = active && !weeks.loading && !pdf.loading && !calendar.loading;
  const toggle = (key: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div>
      <p className="muted" style={{ marginBottom: "0.75rem" }}>
        Fechas y horas concretas en las que NINGUNA asignatura ni grupo de este horario tiene clase, útiles por ejemplo para fijar una tutoría o mover una clase sin choques. Solo cuentan los días de la semana con clase, dentro del horario habitual del curso ({formatHour(windowStart)}–{formatHour(windowEnd)}) y sin festivos. Junto a cada hueco se indica la semana del curso (la numeración del PDF). No depende de lo que hayas marcado.
      </p>

      {catalog.data && (
        <div className="gaps-rooms">
          <label htmlFor="gaps-subject">Comprobar las aulas habituales de una asignatura</label>
          <select
            id="gaps-subject"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setHidden(new Set());
            }}
          >
            <option value="">No comprobar aulas</option>
            {subjects.map((s) => (
              <option key={s.acronym} value={s.acronym}>
                {s.name}
              </option>
            ))}
          </select>
          {active && rooms.length === 0 && <p className="muted gaps-rooms__note">Esta asignatura no tiene ningún aula reconocible en el horario.</p>}
          {rooms.length > 0 && (
            <>
              <div className="chip-row gaps-rooms__chips">
                {rooms.map((r) => (
                  <button key={r.key} type="button" className={`chip ${hidden.has(r.key) ? "" : "chip--on"}`} aria-pressed={!hidden.has(r.key)} title={roomSummary(r) || undefined} onClick={() => toggle(r.key)}>
                    {r.name}
                  </button>
                ))}
              </div>
              <p className="muted gaps-rooms__note">
                En cada hueco aparecen las aulas marcadas que están libres, con la franja si solo lo están una parte. En línea discontinua, las que no se han podido comprobar en Nexus (semana aún sin consultar o aula que Nexus no gestiona): solo se han tenido en cuenta las clases de los horarios publicados.
              </p>
            </>
          )}
        </div>
      )}

      {months.length === 0 ? (
        <p className="muted">No se ha encontrado ningún hueco dentro de ese horario — el horario del curso está completo.</p>
      ) : (
        months.map(([monthKey, monthSlots]) => (
          <div key={monthKey} style={{ marginTop: "1rem" }}>
            <h3 style={{ fontSize: "0.9rem", marginBottom: "0.5rem" }}>{monthLabel(monthKey)}</h3>
            <div style={{ overflowX: "auto" }}>
              <div className="gaps-columns" style={{ gridTemplateColumns: `repeat(${weekdays.length}, minmax(150px, 1fr))` }}>
                {weekdays.map((day) => {
                  const daySlots = monthSlots.filter((s) => s.day === day);
                  return (
                    <div key={day} className="gaps-day">
                      <div className="gaps-day__header">{DAY_LABELS[day]}</div>
                      {daySlots.length === 0 ? (
                        <p className="muted" style={{ fontSize: "0.78rem" }}>
                          Sin huecos
                        </p>
                      ) : (
                        daySlots.map((slot, i) => (
                          <div key={i} className="gaps-slot">
                            <span className="gaps-slot__date">{dayOfMonth(slot.date)}</span>
                            <span className="gaps-slot__hours">
                              {formatHour(slot.hourStart)}–{formatHour(slot.hourEnd)}
                            </span>
                            <span className="muted" style={{ fontSize: "0.72rem" }} title="Semana del curso (numeración del PDF)">
                              Sem. {slot.week}
                            </span>
                            {ready && shownRooms.length > 0 && <GapRooms slot={slot} rooms={shownRooms} occupancy={occupancy} />}
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/** Aulas libres durante un hueco: entero, o solo en parte (se indica la franja). */
function GapRooms({ slot, rooms, occupancy }: { slot: GapSlot; rooms: Room[]; occupancy: (room: Room, monday: string) => WeekOccupancy }) {
  const monday = mondayOf(slot.date);
  const free = rooms.flatMap((room) => {
    const occ = occupancy(room, monday);
    const runs = freeRuns(occ, slot.day, slot.hourStart, slot.hourEnd);
    return runs.length ? [{ room, occ, runs, whole: runs.length === 1 && runs[0]![0] === slot.hourStart && runs[0]![1] === slot.hourEnd }] : [];
  });
  if (free.length === 0) return <span className="gaps-slot__rooms gaps-slot__rooms--none">Aulas ocupadas</span>;
  return (
    <span className="gaps-slot__rooms">
      {free.map(({ room, occ, runs, whole }) => (
        <Link
          key={room.key}
          to={roomHref(room.key, monday)}
          className={`gaps-room ${occ.source === "pdf" ? "gaps-room--unconfirmed" : ""}`}
          title={`${room.name} libre${whole ? " todo el hueco" : ` de ${runs.map(([a, b]) => `${formatHour(a)} a ${formatHour(b)}`).join(" y de ")}`}${occ.source === "pdf" ? " (sin comprobar en Nexus)" : ""}`}
        >
          {room.name}
          {!whole && <small> {runs.map(([a, b]) => `${a}–${b}`).join(", ")}</small>}
        </Link>
      ))}
    </span>
  );
}

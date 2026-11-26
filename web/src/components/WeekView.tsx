import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { ACTIVITY_HUE, activityOf, type CalEvent } from "../lib/events";
import { addDays, formatMinutes } from "../lib/rooms";
import { RoomLink } from "./RoomLink";
import { DayTabs, WeekGrid, hasPassed, useNarrow, useNow, useVisibleDay, weekRange, type Now } from "./WeekGrid";

const DAYS = [0, 1, 2, 3, 4];
/** La tabla se alarga para enseñar la hora actual, pero no más allá de este horario. */
const [EARLIEST, LATEST] = [8, 21];
const DATE_FMT = new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

const utc = (key: string) => new Date(`${key}T00:00:00Z`);

/** Eventos de un día que se pisan entre sí: comparten celda, repartidos en carriles. Horas en punto. */
interface Cluster {
  start: number;
  end: number;
  lanes: number;
  items: Array<{ ev: CalEvent; lane: number }>;
}

function clusters(events: CalEvent[]): Cluster[] {
  const out: Cluster[] = [];
  let laneEnds: number[] = [];
  for (const ev of [...events].sort((a, b) => a.startHour - b.startHour || b.hours - a.hours)) {
    let cluster = out[out.length - 1];
    if (!cluster || ev.startHour >= cluster.end) {
      cluster = { start: ev.startHour, end: ev.startHour, lanes: 0, items: [] };
      out.push(cluster);
      laneEnds = [];
    }
    let lane = laneEnds.findIndex((end) => end <= ev.startHour);
    if (lane === -1) lane = laneEnds.push(0) - 1;
    laneEnds[lane] = ev.startHour + ev.hours;
    cluster.end = Math.max(cluster.end, ev.startHour + ev.hours);
    cluster.lanes = laneEnds.length;
    cluster.items.push({ ev, lane });
  }
  return out;
}

function ClusterBlocks({ cluster, date, now }: { cluster: Cluster; date: string; now: Now }) {
  const span = cluster.end - cluster.start;
  return (
    <>
      {cluster.items.map(({ ev, lane }, i) => {
        const [subject] = ev.summary.split(" [");
        const past = hasPassed(date, (ev.startHour + ev.hours) * 60, now);
        const place = {
          top: `${((ev.startHour - cluster.start) / span) * 100}%`,
          height: `${(ev.hours / span) * 100}%`,
          left: `${(lane / cluster.lanes) * 100}%`,
          width: `${100 / cluster.lanes}%`,
        };
        const time = `${formatMinutes(ev.startHour * 60)}–${formatMinutes((ev.startHour + ev.hours) * 60)}`;
        // En un carril estrecho de una hora no caben nombre y grupo en la misma línea: van en dos.
        const shape = ev.hours >= 2 ? "room-block--tall" : cluster.lanes > 1 ? "room-block--tall room-block--compact" : "";
        return (
          <div key={i} className="week-lane" style={place}>
            <div
              className={`room-block room-block--activity ${shape} ${past ? "room-block--past" : ""}`}
              style={{ "--ev-hue": ACTIVITY_HUE[activityOf(ev.group)] } as CSSProperties}
              title={`${ev.summary} · ${time}${ev.location ? ` · ${ev.location}` : ""}${past ? " · ya ha pasado" : ""}`}
            >
              <span className="room-block__subject">{subject}</span>
              <span className="room-block__group">
                {ev.group}
                {ev.location ? (
                  <>
                    {" · "}
                    <RoomLink name={ev.location} date={ev.date} />
                  </>
                ) : null}
              </span>
              {past && <span className="room-week__sr">(ya ha pasado)</span>}
            </div>
          </div>
        );
      })}
    </>
  );
}

/** Vista «Semana» de un horario: las clases de una semana del curso, con el mismo formato que las aulas. */
export function WeekView({ classes, holidays }: { classes: CalEvent[]; holidays: CalEvent[] }) {
  const weeks = useMemo(() => {
    const map = new Map<number, { monday: string; classes: CalEvent[]; holidays: CalEvent[] }>();
    const ensure = (ev: CalEvent) => {
      let w = map.get(ev.week);
      if (!w) {
        w = { monday: addDays(ev.date, -ev.weekday), classes: [], holidays: [] };
        map.set(ev.week, w);
      }
      return w;
    };
    for (const ev of classes) ensure(ev).classes.push(ev);
    for (const ev of holidays) ensure(ev).holidays.push(ev);
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [classes, holidays]);

  const now = useNow();
  const narrow = useNarrow();
  // La semana en curso o, si no tiene clases, la siguiente que las tenga.
  const initial = useMemo(() => {
    const idx = weeks.findIndex(([, w]) => addDays(w.monday, 6) >= now.date);
    return idx === -1 ? Math.max(0, weeks.length - 1) : idx;
  }, [weeks, now.date]);
  const [idx, setIdx] = useState(initial);
  useEffect(() => setIdx(initial), [initial]);

  const [minH, maxH] = useMemo(() => {
    if (classes.length === 0) return [9, 15];
    return [Math.min(...classes.map((e) => e.startHour)), Math.max(...classes.map((e) => e.startHour + e.hours))];
  }, [classes]);

  const current = weeks[Math.min(idx, weeks.length - 1)];
  const monday = current?.[1].monday ?? now.date;
  const [day, setDay] = useVisibleDay(monday, DAYS, now);

  if (!current) return <p className="muted">No hay eventos en el cuatrimestre.</p>;
  const week = current[1];

  // Si hoy está en la semana, la tabla llega hasta la hora actual para poder marcarla.
  const hasToday = DAYS.some((d) => addDays(monday, d) === now.date) && now.minutes >= EARLIEST * 60 && now.minutes <= LATEST * 60;
  const first = hasToday ? Math.min(minH, Math.floor(now.minutes / 60)) : minH;
  const last = hasToday ? Math.max(maxH, Math.ceil(now.minutes / 60)) : maxH;
  const bounds = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * 60);

  const days = narrow ? [day] : DAYS;
  const columns = days.map((d) => ({
    date: addDays(monday, d),
    holiday: week.holidays.find((h) => h.weekday === d),
    clusters: clusters(week.classes.filter((e) => e.weekday === d)),
  }));

  return (
    <div className="week-view">
      <div className="room-week__bar">
        <button type="button" className="secondary room-week__arrow room-week__arrow--prev" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0} aria-label="Semana anterior">
          <ChevronLeft size={16} aria-hidden />
        </button>
        <button type="button" className="secondary room-week__arrow room-week__arrow--next" onClick={() => setIdx((i) => Math.min(weeks.length - 1, i + 1))} disabled={idx >= weeks.length - 1} aria-label="Semana siguiente">
          <ChevronRight size={16} aria-hidden />
        </button>
        <h2 className="room-week__range">{weekRange(monday, DAYS.length, narrow)}</h2>
        <select className="week-view__select" value={idx} onChange={(e) => setIdx(Number(e.target.value))} aria-label="Semana del curso">
          {weeks.map(([n, w], i) => (
            <option key={n} value={i}>
              Semana {n} · {DATE_FMT.format(utc(w.monday))} – {DATE_FMT.format(utc(addDays(w.monday, 4)))}
            </option>
          ))}
        </select>
        <button type="button" className="secondary room-week__today-button" disabled={idx === initial} onClick={() => setIdx(initial)}>
          Hoy
        </button>
      </div>

      {narrow && <DayTabs monday={monday} days={DAYS} day={day} onDay={setDay} />}

      <WeekGrid
        dates={columns.map((c) => c.date)}
        bounds={bounds}
        now={now}
        cell={(column, row) => {
          const { date, holiday, clusters: own } = columns[column]!;
          const hour = first + row;
          if (holiday && own.length === 0) {
            return row === 0 ? { rowSpan: bounds.length - 1, className: "room-week__closed", content: <span title={holiday.summary}>Festivo</span> } : null;
          }
          const cluster = own.find((c) => hour >= c.start && hour < c.end);
          if (!cluster) return {};
          if (hour !== cluster.start) return null;
          return {
            rowSpan: cluster.end - cluster.start,
            content: <ClusterBlocks cluster={cluster} date={date} now={now} />,
          };
        }}
      />
    </div>
  );
}

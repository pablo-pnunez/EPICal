/**
 * El formato común de las tablas semanales (ficha de un aula y vista «Semana» de los horarios): filas de una
 * hora todas iguales, el día de hoy resaltado y una línea en la hora actual. Quien la usa solo decide qué va
 * en cada celda. Sus estilos son los `.room-week*` de own.css.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ROOM_DAY_LABELS, addDays, formatMinutes, madridMinutes, todayKey, weekdayOf } from "../lib/rooms";

const SHORT_DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const LONG_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", timeZone: "UTC" });
const RANGE_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const SHORT_RANGE_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** Por debajo de este ancho se ve un día cada vez (el mismo corte que en own.css). */
const NARROW = "(max-width: 640px)";

const utc = (key: string) => new Date(`${key}T00:00:00Z`);

export interface Now {
  /** "aaaa-mm-dd" en Madrid. */
  date: string;
  /** Minutos desde medianoche en Madrid. */
  minutes: number;
}

/** El momento actual, renovado cada medio minuto. */
export function useNow(): Now {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return { date: todayKey(clock), minutes: madridMinutes(clock) };
}

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

/** ¿Ha terminado ya lo que ese día acaba en `endMinutes`? */
export function hasPassed(date: string, endMinutes: number, now: Now): boolean {
  return date < now.date || (date === now.date && endMinutes <= now.minutes);
}

/** "viernes 27 de noviembre", con la inicial en mayúscula. */
export function dayLabel(date: string): string {
  return `${ROOM_DAY_LABELS[weekdayOf(date)] ?? "Domingo"} ${LONG_FMT.format(utc(date))}`;
}

/** "23–27 de noviembre de 2026" (abreviado en pantallas estrechas). */
export function weekRange(monday: string, days: number, narrow: boolean): string {
  return (narrow ? SHORT_RANGE_FMT : RANGE_FMT).formatRange(utc(monday), utc(addDays(monday, days - 1)));
}

const shortDay = (date: string) => `${SHORT_DAYS[weekdayOf(date)]} ${Number(date.slice(8))}`;

/**
 * Día visible en pantallas estrechas: el elegido; si no, hoy (si cae en esa semana) o el primero. La elección
 * vale solo para su semana.
 */
export function useVisibleDay(monday: string, days: number[], now: Now): [number, (day: number) => void] {
  const [picked, setPicked] = useState<{ monday: string; day: number } | null>(null);
  const today = days.find((d) => addDays(monday, d) === now.date);
  const wanted = picked?.monday === monday ? picked.day : (today ?? days[0]!);
  return [days.includes(wanted) ? wanted : days[0]!, (day) => setPicked({ monday, day })];
}

/** Pestañas de día de la vista estrecha. */
export function DayTabs({ monday, days, day, onDay }: { monday: string; days: number[]; day: number; onDay: (day: number) => void }) {
  return (
    <div className="room-week__tabs" role="group" aria-label="Día">
      {days.map((d) => (
        <button key={d} type="button" aria-pressed={d === day} aria-label={dayLabel(addDays(monday, d))} onClick={() => onDay(d)}>
          {shortDay(addDays(monday, d))}
        </button>
      ))}
    </div>
  );
}

export interface GridCell {
  rowSpan?: number;
  className?: string;
  content?: ReactNode;
}

interface Props {
  /** La fecha de cada columna. Con una sola (vista estrecha) la tabla ocupa el ancho disponible. */
  dates: string[];
  /** Límites de las filas en minutos desde medianoche (una fila entre cada dos). */
  bounds: number[];
  now: Now;
  /** Celda de una columna y fila; `null` si la cubre el `rowSpan` de otra. */
  cell: (column: number, row: number) => GridCell | null;
}

export function WeekGrid({ dates, bounds, now, cell }: Props) {
  const todayColumn = dates.indexOf(now.date);
  const [first, last] = [bounds[0]!, bounds[bounds.length - 1]!];
  const showNow = todayColumn >= 0 && now.minutes >= first && now.minutes <= last;
  // Si hoy es la primera columna, la marca de la hora cae sobre la de horas y pisaría el rótulo de su fila.
  const coversLabel = (start: number, end: number) => showNow && todayColumn === 0 && Math.abs((now.minutes - start) / (end - start) - 0.5) < 0.45;
  // La línea se coloca con cuentas: todas las columnas miden igual y la altura es proporcional a la hora.
  const nowStyle = { "--now": (now.minutes - first) / 60, "--column": todayColumn, "--columns": dates.length } as CSSProperties;

  return (
    <div className="room-week__scroll">
      <div className="room-week__inner">
        <table className="room-week">
          <thead>
            <tr>
              <th className="room-week__hour">
                <span className="room-week__sr">Hora</span>
              </th>
              {dates.map((date) => (
                <th key={date} scope="col" abbr={dayLabel(date)} title={dayLabel(date)} className={date === now.date ? "room-week__today" : ""} aria-current={date === now.date ? "date" : undefined}>
                  {shortDay(date)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bounds.slice(0, -1).map((start, row) => (
              // `--dur` (horas que dura la fila) fija su altura: ver .room-week en own.css.
              <tr key={start} style={{ "--dur": (bounds[row + 1]! - start) / 60 } as CSSProperties}>
                <th scope="row" className={`room-week__hour ${coversLabel(start, bounds[row + 1]!) ? "room-week__hour--covered" : ""}`} aria-label={`${formatMinutes(start)}–${formatMinutes(bounds[row + 1]!)}`}>
                  {formatMinutes(start)}
                </th>
                {dates.map((date, column) => {
                  const content = cell(column, row);
                  if (!content) return null;
                  const classes = [date === now.date ? "room-week__today" : "", content.className ?? ""].filter(Boolean).join(" ");
                  return (
                    <td key={date} rowSpan={content.rowSpan} className={classes || undefined}>
                      {content.content}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {showNow && (
          <div className="room-week__now" style={nowStyle} role="img" aria-label={`Hora actual: ${formatMinutes(now.minutes)}`}>
            <span className="room-week__now-time">{formatMinutes(now.minutes)}</span>
            <span className="room-week__now-line" />
          </div>
        )}
      </div>
    </div>
  );
}

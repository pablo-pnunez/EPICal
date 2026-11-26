import { useId, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ROOM_DAY_LABELS, addDays, formatMinutes, parseActivity, type BusySlot, type WeekOccupancy } from "../lib/rooms";

const SHORT_DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const LONG_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", timeZone: "UTC" });

interface Cell {
  slots: BusySlot[];
  start: number;
  end: number;
  rowSpan: number;
  skip: boolean;
}

/**
 * Rejilla de una semana: las filas son los tramos entre horas en punto y entre los límites de las franjas
 * (así una reserva de 10:30 a 12:00 no obliga a partir todo en medias horas), y cada franja ocupa con
 * `rowSpan` las filas que cubre. Si varias clases de los PDF coinciden en el aula, comparten celda.
 */
function buildGrid(occ: WeekOccupancy, days: number[]): { bounds: number[]; columns: Map<number, Cell[]> } {
  const marks = new Set<number>();
  for (let m = occ.hours[0]; m <= occ.hours[1]; m += 60) marks.add(m);
  for (const s of occ.slots) {
    if (s.status !== "ocupado") continue;
    marks.add(Math.max(occ.hours[0], s.start));
    marks.add(Math.min(occ.hours[1], s.end));
  }
  const bounds = [...marks].sort((a, b) => a - b);
  const columns = new Map<number, Cell[]>();
  for (const day of days) {
    const cells: Cell[] = [];
    let head: Cell | null = null;
    let headKey = "";
    for (let i = 0; i < bounds.length - 1; i++) {
      const [start, end] = [bounds[i]!, bounds[i + 1]!];
      const slots = occ.slots.filter((s) => s.day === day && s.start < end && s.end > start);
      const key = slots.map((s) => `${s.start}-${s.end}-${s.status}-${s.activity}`).join("|");
      if (head && key && key === headKey) {
        head.rowSpan++;
        head.end = end;
        cells.push({ slots, start, end, rowSpan: 0, skip: true });
      } else {
        head = { slots, start, end, rowSpan: 1, skip: false };
        headKey = key;
        cells.push(head);
      }
    }
    columns.set(day, cells);
  }
  return { bounds, columns };
}

function Block({ slot, tall, past }: { slot: BusySlot; tall?: boolean; past: boolean }) {
  const text = slot.activity ?? "Ocupada";
  const { subject, group } = parseActivity(text);
  const title = `${text} · ${formatMinutes(slot.start)}–${formatMinutes(slot.end)}${past ? " · ya ha pasado" : ""}`;
  const className = ["room-block", tall ? "room-block--tall" : "", past ? "room-block--past" : ""].filter(Boolean).join(" ");
  const content = (
    <>
      <span className="room-block__subject">{subject}</span>
      {group && <span className="room-block__group">{group}</span>}
      {past && <span className="room-week__sr">(ya ha pasado)</span>}
    </>
  );
  return slot.href ? (
    <Link to={slot.href} className={className} title={title}>
      {content}
    </Link>
  ) : (
    <div className={className} title={title}>
      {content}
    </div>
  );
}

/**
 * Una celda ocupada: un bloque por clase, apilados si caben y, si no, uno al lado del otro. Con tres o más
 * que no caben apiladas (aulas genéricas de los PDF, como «DEPART») un solo botón abre la lista completa.
 */
function Blocks({ cell, isPast }: { cell: Cell; isPast: (slot: BusySlot) => boolean }) {
  const listId = useId();
  const busy = cell.slots.filter((s) => s.status === "ocupado");
  const hours = (cell.end - cell.start) / 60;
  // Cada línea pide algo más de media fila.
  const stacked = busy.length > 1 && hours >= busy.length * 0.6;
  if (busy.length > 2 && !stacked) {
    return (
      <div className="room-week__cell">
        <button type="button" className={`room-block room-block--many ${busy.every(isPast) ? "room-block--past" : ""}`} popoverTarget={listId} title={busy.map((s) => s.activity).join("\n")}>
          {busy.length} clases
        </button>
        <div id={listId} popover="auto" className="room-week__list">
          <strong>
            {formatMinutes(cell.start)}–{formatMinutes(cell.end)}
          </strong>
          {busy.map((s, i) => (
            <Block key={i} slot={s} past={isPast(s)} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className={`room-week__cell ${stacked ? "room-week__cell--stack" : ""}`}>
      {busy.map((s, i) => (
        <Block key={i} slot={s} tall={busy.length === 1 && hours >= 1.5} past={isPast(s)} />
      ))}
    </div>
  );
}

interface Props {
  occ: WeekOccupancy;
  /** Lunes de la semana, "aaaa-mm-dd". */
  monday: string;
  /** Días que se muestran (0=lunes). Con uno solo (móvil) la tabla ocupa el ancho disponible. */
  days: number[];
  /** Fecha y minutos desde medianoche de ahora, en Madrid. */
  now: { date: string; minutes: number };
}

/**
 * Ocupación semanal de un aula en una tabla de filas iguales: cada hora mide lo mismo, tenga lo que tenga.
 * Lo ya terminado se ve atenuado y, si se muestra el día de hoy, una línea marca la hora actual.
 */
export function RoomWeekTable({ occ, monday, days, now }: Props) {
  const { bounds, columns } = buildGrid(occ, days);
  const isToday = (d: number) => addDays(monday, d) === now.date;
  const isPast = (day: number) => (slot: BusySlot) => {
    const date = addDays(monday, day);
    return date < now.date || (date === now.date && slot.end <= now.minutes);
  };
  const todayColumn = days.findIndex(isToday);
  const [first, last] = [bounds[0]!, bounds[bounds.length - 1]!];
  const showNow = todayColumn >= 0 && now.minutes >= first && now.minutes <= last;
  // Si hoy es la primera columna, la marca de la hora cae sobre la de horas y pisaría el rótulo de su fila.
  const coversLabel = (start: number, end: number) => showNow && todayColumn === 0 && Math.abs((now.minutes - start) / (end - start) - 0.5) < 0.45;
  // La línea se coloca con cuentas: todas las columnas miden igual y la altura es proporcional a la hora.
  const nowStyle = { "--now": (now.minutes - first) / 60, "--column": todayColumn, "--columns": days.length } as CSSProperties;

  return (
    <div className="room-week__scroll">
      <div className="room-week__inner">
        <table className={`room-week ${days.length === 1 ? "room-week--single" : ""}`}>
          <thead>
            <tr>
              <th className="room-week__hour">
                <span className="room-week__sr">Hora</span>
              </th>
              {days.map((d) => {
                const date = addDays(monday, d);
                const label = `${ROOM_DAY_LABELS[d]} ${LONG_FMT.format(new Date(`${date}T00:00:00Z`))}`;
                return (
                  <th key={d} scope="col" abbr={label} title={label} className={isToday(d) ? "room-week__today" : ""} aria-current={isToday(d) ? "date" : undefined}>
                    {SHORT_DAYS[d]} {Number(date.slice(8))}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {bounds.slice(0, -1).map((start, i) => (
              // `--dur` (horas que dura la fila) fija su altura: ver .room-week en own.css.
              <tr key={start} style={{ "--dur": (bounds[i + 1]! - start) / 60 } as CSSProperties}>
                <th scope="row" className={`room-week__hour ${coversLabel(start, bounds[i + 1]!) ? "room-week__hour--covered" : ""}`} aria-label={`${formatMinutes(start)}–${formatMinutes(bounds[i + 1]!)}`}>
                  {formatMinutes(start)}
                </th>
                {days.map((d) => {
                  const cell = columns.get(d)![i]!;
                  if (cell.skip) return null;
                  const closed = cell.slots.length > 0 && cell.slots.every((s) => s.status === "no_lectivo");
                  const classes = [isToday(d) ? "room-week__today" : "", closed ? "room-week__closed" : ""].filter(Boolean).join(" ");
                  return (
                    <td key={d} rowSpan={cell.rowSpan} className={classes || undefined}>
                      {closed ? "No lectivo" : cell.slots.length > 0 && <Blocks cell={cell} isPast={isPast(d)} />}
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

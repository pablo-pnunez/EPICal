import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import type { BookingSlot } from "../lib/booking";
import { addDays, formatMinutes, parseActivity, type BusySlot, type WeekOccupancy } from "../lib/rooms";
import { WeekGrid, dayLabel, hasPassed, type Now } from "./WeekGrid";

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

interface SelectionProps {
  start: number;
  end: number;
  /** Cuántos huecos hay marcados en la semana. */
  count: number;
  /** Los botones van solo en uno de ellos: el último que se tocó. */
  actions: boolean;
  onRequest: () => void;
  onClear: () => void;
}

/** Marco sobre un hueco marcado: va sobre su primera celda y se estira por las demás. */
function Selection({ start, end, count, actions, onRequest, onClear }: SelectionProps) {
  const hours = (end - start) / 60;
  const time = `${formatMinutes(start)}–${formatMinutes(end)}`;
  return (
    <div className="room-week__selection" style={{ "--hours": hours } as CSSProperties}>
      {(!actions || hours >= 2) && <span className="room-week__selection-time">{time}</span>}
      {actions && (
        <span className="room-week__selection-actions">
          <button type="button" onClick={onRequest} title={count > 1 ? `Solicitar reserva de los ${count} huecos marcados` : `Solicitar reserva de ${time}`}>
            Solicitar reserva{count > 1 ? ` (${count})` : ""}
          </button>
          <button type="button" className="secondary" onClick={onClear} aria-label="Quitar la selección" title="Quitar la selección">
            <X size={13} aria-hidden />
          </button>
        </span>
      )}
    </div>
  );
}

interface Props {
  occ: WeekOccupancy;
  /** Lunes de la semana, "aaaa-mm-dd". */
  monday: string;
  /** Días que se muestran (0=lunes). */
  days: number[];
  now: Now;
  /** Si se da, los huecos libres que no han pasado se pueden marcar para pedir su reserva. */
  onRequest?: (slots: BookingSlot[]) => void;
}

/** Arrastre en curso: filas de un mismo día, de donde se empezó (`anchor`) a donde se llegó (`head`). */
interface Drag {
  day: number;
  anchor: number;
  head: number;
  /** Con Ctrl y empezando sobre algo marcado, el arrastre desmarca. */
  remove: boolean;
}

/** Lo marcado en una semana. */
interface Marks {
  monday: string;
  /** Celdas marcadas ("día:fila"), sin contar el arrastre en curso. */
  cells: Set<string>;
  drag: Drag | null;
  /** La última celda tocada: en su hueco se ponen los botones. */
  last: string;
}

const cellKey = (day: number, row: number) => `${day}:${row}`;

/** Celdas marcadas contando el arrastre en curso. */
function withDrag({ cells, drag }: Marks): Set<string> {
  if (!drag) return cells;
  const out = new Set(cells);
  for (let row = Math.min(drag.anchor, drag.head); row <= Math.max(drag.anchor, drag.head); row++) {
    if (drag.remove) out.delete(cellKey(drag.day, row));
    else out.add(cellKey(drag.day, row));
  }
  return out;
}

/**
 * Ocupación semanal de un aula (formato de `WeekGrid`); lo ya terminado se ve atenuado.
 *
 * Con `onRequest`, los huecos se marcan arrastrando con el ratón (o tocando la primera y la última hora, y con
 * el teclado igual) y aparece el botón para solicitar la reserva. Con Ctrl (o Cmd) se acumulan huecos de
 * varios días u horas de la misma semana, y se desmarcan los ya marcados.
 */
export function RoomWeekTable({ occ, monday, days, now, onRequest }: Props) {
  const { bounds, columns } = buildGrid(occ, days);
  const [marks, setMarks] = useState<Marks | null>(null);
  const dragging = !!marks?.drag;
  /** Con el ratón se marca al pulsar y arrastrar; el `click` posterior no debe volver a contar. */
  const pointer = useRef("");

  const isFree = (day: number, row: number) => !!onRequest && columns.get(day)![row]!.slots.length === 0 && !hasPassed(addDays(monday, day), bounds[row + 1]!, now);
  /** Hasta dónde se llega desde `from` hacia `to` sin saltar por encima de nada ocupado. */
  const reach = (day: number, from: number, to: number) => {
    const step = Math.sign(to - from);
    let row = from;
    while (row !== to && isFree(day, row + step)) row += step;
    return row;
  };

  // La selección caduca sola al cambiar de semana, y cada hora suya cuando pasa.
  const marked = marks && marks.monday === monday ? withDrag(marks) : new Set<string>();
  const isMarked = (day: number, row: number) => marked.has(cellKey(day, row)) && isFree(day, row);
  /** Los huecos marcados: tramos de filas seguidas de un mismo día, en orden. */
  const ranges: Array<{ day: number; first: number; last: number }> = [];
  for (const day of days) {
    for (let row = 0; row < bounds.length - 1; row++) {
      if (!isMarked(day, row)) continue;
      const open = ranges[ranges.length - 1];
      if (open && open.day === day && open.last === row - 1) open.last = row;
      else ranges.push({ day, first: row, last: row });
    }
  }
  const primary = ranges.find((r) => Array.from({ length: r.last - r.first + 1 }, (_, i) => cellKey(r.day, r.first + i)).includes(marks?.last ?? "")) ?? ranges[ranges.length - 1];
  const slots = ranges.map((r) => ({ date: addDays(monday, r.day), start: bounds[r.first]!, end: bounds[r.last + 1]! }));

  /** Deja marcadas justo las filas de `anchor` a `head` de un día (o sigue arrastrando desde ellas). */
  const select = (day: number, anchor: number, head = anchor, drag = false) => {
    const next: Marks = { monday, cells: new Set(), drag: { day, anchor, head, remove: false }, last: cellKey(day, head) };
    setMarks(drag ? next : { ...next, cells: withDrag(next), drag: null });
  };
  /** Ctrl + teclado o toque: añade o quita una hora sin tocar el resto. */
  const toggle = (day: number, row: number) => {
    const cells = new Set(marked);
    if (!cells.delete(cellKey(day, row))) cells.add(cellKey(day, row));
    setMarks({ monday, cells, drag: null, last: cellKey(day, row) });
  };
  /** Toque, teclado o Mayús + clic: amplía el hueco marcado o, si no puede, empieza otro. */
  const extend = (day: number, row: number) => {
    const only = ranges.length === 1 ? ranges[0] : undefined;
    if (!only || only.day !== day) return select(day, row);
    if (row >= only.first && row <= only.last) return only.first === only.last ? setMarks(null) : select(day, row);
    const edge = row < only.first ? only.last : only.first;
    return reach(day, edge, row) === row ? select(day, edge, row) : select(day, row);
  };
  const press = (e: PointerEvent, day: number, row: number) => {
    pointer.current = e.pointerType;
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    e.preventDefault(); // que arrastrar no seleccione texto
    if (e.ctrlKey || e.metaKey) {
      return setMarks({ monday, cells: marked, drag: { day, anchor: row, head: row, remove: isMarked(day, row) }, last: cellKey(day, row) });
    }
    if (e.shiftKey) return extend(day, row);
    // Pulsar la única hora marcada la desmarca.
    if (isMarked(day, row) && ranges.length === 1 && ranges[0]!.first === ranges[0]!.last) return setMarks(null);
    select(day, row, row, true);
  };
  const enter = (day: number, row: number) => {
    const drag = marks?.drag;
    if (!drag || drag.day !== day) return;
    const head = reach(day, drag.anchor, row);
    setMarks({ ...marks, drag: { ...drag, head }, last: cellKey(day, head) });
  };

  useEffect(() => {
    if (!dragging) return;
    const stop = () => setMarks((m) => (m?.drag ? { ...m, cells: withDrag(m), drag: null } : m));
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [dragging]);

  const hasMarks = !!marks;
  useEffect(() => {
    if (!hasMarks) return;
    const escape = (e: KeyboardEvent) => {
      // Con el diálogo abierto, Escape es suyo: la selección se conserva.
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setMarks(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [hasMarks]);

  return (
    <WeekGrid
      dates={days.map((d) => addDays(monday, d))}
      bounds={bounds}
      now={now}
      cell={(column, row) => {
        const day = days[column]!;
        const date = addDays(monday, day);
        const cell = columns.get(day)![row]!;
        if (cell.skip) return null;
        const [start, end] = [bounds[row]!, bounds[row + 1]!];
        const closed = cell.slots.length > 0 && cell.slots.every((s) => s.status === "no_lectivo");
        const free = isFree(day, row);
        const selected = isMarked(day, row);
        const opens = ranges.find((r) => r.day === day && r.first === row);
        return {
          rowSpan: cell.rowSpan,
          className: [closed ? "room-week__closed" : "", selected ? "room-week__selected" : ""].filter(Boolean).join(" "),
          content: closed ? (
            "No lectivo"
          ) : (
            <>
              {cell.slots.length > 0 && <Blocks cell={cell} isPast={(s) => hasPassed(date, s.end, now)} />}
              {free && (
                <button
                  type="button"
                  className="room-week__pick"
                  aria-pressed={selected}
                  aria-label={`Hueco libre: ${dayLabel(date)}, de ${formatMinutes(start)} a ${formatMinutes(end)}`}
                  onPointerDown={(e) => press(e, day, row)}
                  onPointerEnter={() => enter(day, row)}
                  onClick={(e) => {
                    if (pointer.current === "mouse" && e.detail > 0) return;
                    if (e.ctrlKey || e.metaKey) toggle(day, row);
                    else extend(day, row);
                  }}
                />
              )}
              {opens && (
                <Selection start={start} end={bounds[opens.last + 1]!} count={slots.length} actions={!dragging && opens === primary} onRequest={() => onRequest!(slots)} onClear={() => setMarks(null)} />
              )}
            </>
          ),
        };
      }}
    />
  );
}

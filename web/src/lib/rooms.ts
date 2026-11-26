/**
 * Ocupación de aulas, combinando las dos fuentes que publica el servidor (ver server/src/pipeline/rooms.ts):
 *
 *  - la instantánea de Nexus de una semana (`RoomWeek`): reservas reales, incluidas las que no son clases;
 *  - las clases de los horarios PDF (`RoomPdfOccupancy`), como patrón semanal que aquí se expande a fechas.
 *
 * Para cada aula y semana se usa Nexus si hay instantánea y el aula está en ella; si no, las clases de los
 * PDF. La fuente acompaña siempre al resultado para que la interfaz pueda avisar: con solo los PDF un aula
 * «libre» puede tener una reserva que no es una clase.
 */

import type { Room, RoomCatalog, RoomPdfOccupancy, RoomPdfUse, RoomSlot, RoomWeek } from "../types";
import { isCourseCalendar, type AcademicCalendar } from "./events";

const DAY_MS = 86_400_000;
const MADRID_YMD = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });

/** Rejilla que se muestra cuando no hay datos de Nexus que la fijen: 09:00-20:00, como la de Nexus. */
export const DEFAULT_HOURS: [number, number] = [540, 1200];
export const ROOM_DAY_LABELS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

/** Copia de `roomKey` del servidor (server/src/nexus/roomInfo.ts): clave estable de un aula a partir de su nombre. */
export function roomKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/\./g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Aula del catálogo a partir del nombre que aparece en un horario (o de su clave), resolviendo los alias. */
export function findRoom(catalog: RoomCatalog | null | undefined, name: string): Room | null {
  if (!catalog) return null;
  const key = roomKey(name);
  const target = catalog.aliases?.[key] ?? key;
  return catalog.rooms.find((r) => r.key === target) ?? null;
}

export function roomHref(name: string, monday?: string): string {
  return `/aulas/${encodeURIComponent(roomKey(name))}${monday ? `?semana=${monday}` : ""}`;
}

/** "20 PC", "164 plazas"... lo esencial de un aula en pocas palabras; vacío si no se sabe nada. */
export function roomSummary(room: Room): string {
  const parts: string[] = [];
  if (room.seats !== null) parts.push(room.computerType ? `${room.seats} ${room.computerType === "MAC" ? "Mac" : "PC"}` : `${room.seats} plazas${room.seatsFromGis ? " según el GIS" : ""}`);
  if (room.accessibleSeats !== null) parts.push(`${room.accessibleSeats} accesibles`);
  if (room.configurable) parts.push("configurable");
  if (room.freeAccess) parts.push("libre acceso");
  if (room.unparsedNote) parts.push(room.unparsedNote);
  if (room.gis?.surface) parts.push(`${Math.round(room.gis.surface)} m²`);
  return parts.join(" · ");
}

// ---------------- Fechas (siempre fechas de calendario "aaaa-mm-dd", sin zona) ----------------

const toMs = (key: string) => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const toKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function todayKey(now = new Date()): string {
  return MADRID_YMD.format(now);
}

const MADRID_HM = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Minutos desde medianoche, hora de Madrid. */
export function madridMinutes(date: Date): number {
  const [h, m] = MADRID_HM.format(date).split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export function isDateKey(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toMs(s));
}

export function addDays(key: string, days: number): string {
  return toKey(toMs(key) + days * DAY_MS);
}

/** 0=lunes .. 6=domingo */
export function weekdayOf(key: string): number {
  return (new Date(toMs(key)).getUTCDay() + 6) % 7;
}

export function mondayOf(key: string): string {
  return addDays(key, -weekdayOf(key));
}

function dmyToKey(dmy: string): string {
  const [d, m, y] = dmy.split("/");
  return `${y}-${m!.padStart(2, "0")}-${d!.padStart(2, "0")}`;
}

// ---------------- Ocupación de una semana ----------------

export interface BusySlot extends RoomSlot {
  /** Solo en las clases que salen de un PDF: enlace a su horario. */
  href?: string;
}

export interface WeekOccupancy {
  /** "nexus" = reservas reales; "pdf" = solo las clases de los horarios publicados. */
  source: "nexus" | "pdf";
  /** Cuándo se consultó Nexus (solo con source "nexus"). */
  fetchedAt: string | null;
  hours: [number, number];
  slots: BusySlot[];
}

const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);

/** ¿Es `acronym` ("COMP_SIS_G") una abreviatura de `name` ("Componentes en Sistemas Guiados")? Cada trozo abre una palabra, en orden. */
function abbreviates(acronym: string, name: string): boolean {
  if (acronym === name || (!acronym.includes("_") && acronym !== acronym.toUpperCase())) return false;
  const full = words(name);
  let next = 0;
  return words(acronym).every((part) => {
    while (next < full.length && !full[next]!.startsWith(part)) next++;
    return next++ < full.length;
  });
}

/** Texto de una franja, separado en lo que se enseña en la tabla de un aula. */
export interface Activity {
  subject: string;
  /** "PL13", "TE-A"…; null en las reservas que no son clases. */
  group: string | null;
}

const GROUP_CODE = /^(TEA?|PAS?|PL|TG|TUG|CEX|ENG|ING|GRUPO|[A-F])(?![A-Za-zÀ-ÿ])/;

/**
 * "2-Tecnología Eléctrica (PL13)" (Nexus, con el curso delante) o "Tecnología Eléctrica [PL13]" (PDF) en
 * asignatura y grupo. En las reservas que no son clases, "Actividades (…)" se queda con la descripción.
 */
export function parseActivity(text: string): Activity {
  const value = text.trim();
  const close = value.slice(-1);
  if (close === ")" || close === "]") {
    const open = close === ")" ? "(" : "[";
    // Paréntesis que abre el último grupo, contando los anidados: "(TE-A (rec))".
    let depth = 0;
    for (let i = value.length - 1; i > 0; i--) {
      if (value[i] === close) depth++;
      else if (value[i] === open && --depth === 0) {
        const subject = value.slice(0, i).trim();
        const inside = value.slice(i + 1, -1).trim();
        if (inside.length <= 24 && GROUP_CODE.test(inside)) return { subject: subject.replace(/^\d-/, ""), group: inside };
        if (subject === "Actividades" && inside) return { subject: inside, group: null };
        break;
      }
    }
  }
  return { subject: value, group: null };
}

/** Clases de los PDF que caen en la semana de `monday`, más los festivos de esa semana como días no lectivos. */
function pdfWeekSlots(uses: RoomPdfUse[], monday: string, calendar: AcademicCalendar | null): BusySlot[] {
  const slots: BusySlot[] = [];
  const mondayMs = toMs(monday);
  const holidays = new Set<number>();
  for (const cal of Object.values(calendar ?? {})) {
    if (!isCourseCalendar(cal)) continue;
    for (const f of cal.festivos) {
      const day = Math.round((toMs(dmyToKey(f)) - mondayMs) / DAY_MS);
      if (day >= 0 && day <= 5) holidays.add(day);
    }
  }
  for (const day of holidays) slots.push({ day, start: 0, end: 24 * 60, status: "no_lectivo", activity: null });

  const thisWeek = uses.filter((u) => {
    if (holidays.has(u.day)) return false;
    const cal = calendar?.[u.academicYear];
    const q = isCourseCalendar(cal) ? (u.cuatrimestre === 1 ? cal.q1 : cal.q2) : undefined;
    if (!q) return false;
    const first = toMs(dmyToKey(q.start));
    const date = mondayMs + u.day * DAY_MS;
    if (date < first || date > toMs(dmyToKey(q.end))) return false;
    // Misma cuenta que `buildEvents` (lib/events.ts): semanas transcurridas desde el lunes de la primera semana.
    const firstMonday = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY_MS;
    return u.weeks.includes(q.first_week + Math.floor((date - firstMonday) / (7 * DAY_MS)));
  });
  for (const u of thisWeek) {
    // La misma clase sale con su nombre en el PDF de un grado y con el acrónimo en el de otro: queda el nombre.
    const named = thisWeek.some((o) => o.day === u.day && o.group === u.group && o.hourStart === u.hourStart && o.hourEnd === u.hourEnd && abbreviates(u.subject, o.subject));
    if (named) continue;
    slots.push({ day: u.day, start: u.hourStart * 60, end: u.hourEnd * 60, status: "ocupado", activity: `${u.subject} [${u.group}]`, href: u.href });
  }
  // Los PDF traen una fila por hora: las horas seguidas de la misma clase se unen en una franja.
  slots.sort((a, b) => a.day - b.day || (a.activity ?? "").localeCompare(b.activity ?? "") || a.start - b.start);
  const merged: BusySlot[] = [];
  for (const s of slots) {
    const last = merged[merged.length - 1];
    if (last && last.day === s.day && last.status === s.status && last.activity === s.activity && last.href === s.href && last.end >= s.start) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged.sort((a, b) => a.day - b.day || a.start - b.start);
}

/** Ocupación de un aula en la semana de `monday`. `week` es la instantánea de Nexus de esa semana, si existe. */
export function roomWeekOccupancy(room: Room, monday: string, week: RoomWeek | null, pdf: RoomPdfOccupancy | null, calendar: AcademicCalendar | null): WeekOccupancy {
  const fromNexus = room.nexus ? week?.rooms[room.key] : undefined;
  if (week && fromNexus) return { source: "nexus", fetchedAt: week.fetchedAt, hours: week.hours, slots: fromNexus };
  const slots = pdfWeekSlots(pdf?.rooms[room.key] ?? [], monday, calendar);
  const busy = slots.filter((s) => s.status === "ocupado");
  const hours: [number, number] = [Math.min(DEFAULT_HOURS[0], ...busy.map((s) => s.start)), Math.max(DEFAULT_HOURS[1], ...busy.map((s) => s.end))];
  return { source: "pdf", fetchedAt: null, hours, slots };
}

/** Franjas no libres que pisan [start, end) (minutos) un día (0=lunes) de esa semana. */
export function overlapping(occ: WeekOccupancy, day: number, start: number, end: number): BusySlot[] {
  return occ.slots.filter((s) => s.day === day && s.start < end && s.end > start);
}

/** Tramos libres, por horas enteras, dentro de [hourStart, hourEnd) un día de esa semana. */
export function freeRuns(occ: WeekOccupancy, day: number, hourStart: number, hourEnd: number): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let open: number | null = null;
  for (let h = hourStart; h <= hourEnd; h++) {
    const free = h < hourEnd && overlapping(occ, day, h * 60, (h + 1) * 60).length === 0;
    if (free && open === null) open = h;
    if (!free && open !== null) {
      runs.push([open, h]);
      open = null;
    }
  }
  return runs;
}

export function formatMinutes(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

const AGO_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

/** Texto que acompaña a cualquier dato de ocupación para decir de dónde sale. */
export function sourceNote(occ: Pick<WeekOccupancy, "source" | "fetchedAt">): string {
  return occ.source === "nexus" && occ.fetchedAt
    ? `Reservas de Nexus, consultadas el ${AGO_FMT.format(new Date(occ.fetchedAt))}.`
    : "Solo clases de los horarios publicados: puede haber reservas de otro tipo que aquí no constan.";
}

import * as cheerio from "cheerio";
import type { RoomSlot } from "../types.js";

/**
 * Lectura del HTML de Nexus (ASP clásico, sin ids ni clases: se localiza todo por los `name` de formulario,
 * que son los que procesa el propio ASP). El flujo y los nombres salen de navegar la aplicación real:
 * consulta.asp -> Comun/informeHorarios.asp?opt=sel (curso docente) -> ?opt=selOpciones (parámetros del
 * informe) -> Comun/iwhorarios.asp?opt=show (una tabla por aula).
 */

export class NexusParseError extends Error {}

/** Texto de una celda sin los `&nbsp` (que Nexus usa como relleno) ni espacios repetidos. */
function clean(text: string): string {
  return text.replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

/** Valores del desplegable de curso docente, p.ej. ["2026/2027"]. */
export function parseCourseOptions(html: string): string[] {
  const $ = cheerio.load(html);
  return $("select[name='CursoDocente'] option")
    .map((_, o) => $(o).attr("value") ?? "")
    .get()
    .filter(Boolean);
}

export interface NexusRoomOption {
  /** Id interno de Nexus. Cambia de un curso a otro: solo vale dentro de la sesión que lo leyó. */
  id: string;
  /** Texto de la opción con los espacios normalizados, p.ej. "AN-B (164)". Es la cabecera de su tabla en el informe. */
  label: string;
}

export interface NexusParams {
  rooms: NexusRoomOption[];
  /** Campos ocultos que el formulario reenvía tal cual. */
  hidden: Record<string, string>;
}

export function parseParams(html: string): NexusParams {
  const $ = cheerio.load(html);
  const rooms: NexusRoomOption[] = [];
  $("select[name='aulasSel'] option").each((_, o) => {
    const id = $(o).attr("value") ?? "";
    if (!/^\d+$/.test(id)) return; // "TODAS"
    rooms.push({ id, label: clean($(o).text()) });
  });
  if (rooms.length === 0) throw new NexusParseError("No se encontró el desplegable de aulas: el curso no existe o Nexus cambió de maquetado");
  const hidden: Record<string, string> = {};
  $("form[name='form1'] input[type='hidden']").each((_, i) => {
    const name = $(i).attr("name");
    if (name) hidden[name] = $(i).attr("value") ?? "";
  });
  return { rooms, hidden };
}

export interface NexusRoomTable {
  /** Cabecera de la tabla: el mismo texto que la opción del desplegable. */
  label: string;
  slots: RoomSlot[];
}

export interface NexusWeekReport {
  /** Lunes de la semana que Nexus dice haber resuelto, "aaaa-mm-dd"; null si no se pudo leer. */
  monday: string | null;
  /** Rango horario de la rejilla, en minutos desde medianoche. */
  hours: [number, number];
  tables: NexusRoomTable[];
}

const DAYS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

function dayIndex(text: string): number {
  return DAYS.indexOf(
    clean(text)
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
  );
}

interface Cell {
  status: "libre" | RoomSlot["status"];
  activity: string | null;
}

/** Rótulos de día sin clase: «Dia no lectivo» (sábados, días sin docencia) y «Festivo» (festivos y vacaciones). */
const NO_LECTIVO = /^(d[ií]a no lectivo|festivo)$/i;

export function classify(text: string): Cell {
  if (text === "") return { status: "libre", activity: null };
  if (NO_LECTIVO.test(text)) return { status: "no_lectivo", activity: null };
  return { status: "ocupado", activity: text };
}

/**
 * Convierte la rejilla de una tabla (ya con los `rowspan` resueltos) en franjas no libres.
 *
 * Cada hora ocupa varias filas (dos, de media hora). Las aulas se reservan por horas completas, pero Nexus
 * solo imprime el nombre de la actividad en una de las mitades y deja la otra en blanco: una mitad «libre»
 * junto a otra ocupada dentro de la misma hora es un artefacto de la tabla, no un hueco real, y hereda la
 * actividad de la ocupada. Las franjas contiguas iguales se fusionan.
 */
function buildSlots(grid: string[][], dayCols: number[]): { slots: RoomSlot[]; hours: [number, number] | null } {
  // Filas agrupadas por hora (la etiqueta "09:00 - 10:00" se repite en todas las filas que cubre su rowspan).
  const hoursRows: { start: number; end: number; rows: string[][] }[] = [];
  for (const row of grid) {
    const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(row[0] ?? "");
    if (!m) continue;
    const start = Number(m[1]) * 60 + Number(m[2]);
    const end = Number(m[3]) * 60 + Number(m[4]);
    const last = hoursRows[hoursRows.length - 1];
    if (last && last.start === start && last.end === end) last.rows.push(row);
    else hoursRows.push({ start, end, rows: [row] });
  }
  if (hoursRows.length === 0) return { slots: [], hours: null };

  const slots: RoomSlot[] = [];
  dayCols.forEach((day, i) => {
    if (day < 0) return;
    const col = i + 1;
    let open: RoomSlot | null = null;
    for (const hour of hoursRows) {
      const cells = hour.rows.map((r) => classify(r[col] ?? ""));
      const busy = cells.find((c) => c.status === "ocupado");
      const step = (hour.end - hour.start) / cells.length;
      cells.forEach((cell, n) => {
        const c = cell.status === "libre" && busy ? busy : cell;
        const start = hour.start + Math.round(step * n);
        const end = hour.start + Math.round(step * (n + 1));
        if (c.status === "libre") {
          open = null;
          return;
        }
        if (open && open.end === start && open.status === c.status && open.activity === c.activity) open.end = end;
        else {
          open = { day, start, end, status: c.status, activity: c.activity };
          slots.push(open);
        }
      });
    }
  });
  return { slots, hours: [hoursRows[0]!.start, hoursRows[hoursRows.length - 1]!.end] };
}

/** Informe semanal: una tabla por aula pedida. */
export function parseWeekReport(html: string): NexusWeekReport {
  const $ = cheerio.load(html);
  const tables: NexusRoomTable[] = [];
  let hours: [number, number] | null = null;

  $("table").each((_, table) => {
    const trs = $(table)
      .find("tr")
      .filter((_, tr) => $(tr).closest("table").is(table))
      .toArray();
    const header = $(trs[0]).children("td").toArray();
    // La tabla del título también lleva un <b>, pero en una sola celda; las de aula tienen aula + días.
    if (header.length < 2 || $(header[0]).find("b").length === 0) return;
    const dayCols = header.slice(1).map((td) => dayIndex($(td).text()));
    if (dayCols.every((d) => d < 0)) return;

    // Rejilla con los rowspan resueltos (la tabla no usa colspan).
    const cols = header.length;
    const carry = new Array<number>(cols).fill(0);
    const carried = new Array<string>(cols).fill("");
    const grid: string[][] = [];
    for (const tr of trs.slice(1)) {
      const tds = $(tr).children("td").toArray();
      let next = 0;
      const row = new Array<string>(cols).fill("");
      for (let c = 0; c < cols; c++) {
        if (carry[c]! > 0) {
          row[c] = carried[c]!;
          carry[c]!--;
          continue;
        }
        const td = tds[next++];
        if (!td) continue;
        const text = clean($(td).text());
        row[c] = text;
        const span = Number($(td).attr("rowspan") ?? "1");
        if (span > 1) {
          carry[c] = span - 1;
          carried[c] = text;
        }
      }
      grid.push(row);
    }

    const built = buildSlots(grid, dayCols);
    if (!built.hours) return;
    hours = hours ? [Math.min(hours[0], built.hours[0]), Math.max(hours[1], built.hours[1])] : built.hours;
    tables.push({ label: clean($(header[0]).text()), slots: built.slots });
  });

  if (tables.length === 0 || !hours) throw new NexusParseError("El informe de Nexus no trae ninguna tabla de aula");
  const m = /Semana del (\d{2})\/(\d{2})\/(\d{4})/.exec($("body").text());
  return { monday: m ? `${m[3]}-${m[2]}-${m[1]}` : null, hours, tables };
}

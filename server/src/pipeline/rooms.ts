import fs from "node:fs/promises";
import { config } from "../config.js";
import { log } from "../log.js";
import { NexusSession } from "../nexus/client.js";
import type { NexusRoomOption } from "../nexus/parse.js";
import { buildRoom, matchNexusKey, roomKey, splitRoomLabel } from "../nexus/roomInfo.js";
import { paths } from "../paths.js";
import type { Catalog, ParsedSchedule, Room, RoomCatalog, RoomPdfOccupancy, RoomPdfUse, RoomSlot, RoomWeek } from "../types.js";
import { ensureDir, readJsonIfExists, writeJsonPublic } from "../util.js";
import { effectiveCalendar } from "./calendar.js";

/**
 * Aulas: catálogo y ocupación, de dos fuentes que se combinan en el navegador (web/src/lib/rooms.ts).
 *
 *  - Los horarios PDF ya extraídos dicen en qué aula es cada clase (`pdf-occupancy.json`). Siempre disponible,
 *    pero solo conoce las clases y como patrón semanal.
 *  - Nexus, la aplicación de reservas de la EPI, conoce además lo que no son clases (defensas de TFG,
 *    ponencias, cursos, exámenes) y la capacidad de cada aula. Se guarda una instantánea por semana
 *    (`weeks/<lunes>.json`). Solo cubre las aulas que gestiona el centro: los laboratorios de departamento
 *    que salen en los PDF no están en Nexus.
 *
 * Nexus es lento (unos 4 s por aula y semana) y solo responde dentro de la red de la Universidad, así que
 * nunca se consulta al servir una página: se recorre aquí, en serie, tras la actualización diaria. Cada vez se
 * renuevan las próximas `NEXUS_WEEKS_FRESH` semanas y, con el tiempo que quede de `NEXUS_BUDGET_MINUTES`,
 * las semanas más antiguas del resto del cuatrimestre. Si Nexus falla se conserva lo ya publicado.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** Semanas tras el fin de las clases que se siguen consultando: es cuando las aulas se reservan para exámenes. */
const WEEKS_AFTER_QUARTER = 4;
const MAX_HORIZON_WEEKS = 30;
const BATCH_PAUSE_MS = 1000;

export interface RoomsStats {
  rooms: number;
  nexusRooms: number;
  weeksFetched: string[];
  weeksFailed: string[];
  weeksPublished: number;
  nexusError: string | null;
}

let running: Promise<RoomsStats> | null = null;

export function isRoomsRefreshRunning(): boolean {
  return running !== null;
}

/** Lanza (o se une a) una actualización de aulas. `all` ignora el presupuesto de tiempo (primera carga). */
export function refreshRooms(opts: { all?: boolean } = {}): Promise<RoomsStats> {
  if (!running) {
    running = runRefreshRooms(opts).finally(() => {
      running = null;
    });
  }
  return running;
}

const MADRID_YMD = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });

/** Lunes (medianoche UTC «de calendario») de la semana de Madrid que contiene `now`. */
function currentMonday(now = new Date()): number {
  const [y, m, d] = MADRID_YMD.format(now).split("-").map(Number) as [number, number, number];
  const day = Date.UTC(y, m - 1, d);
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dmy = (ms: number) => ymd(ms).split("-").reverse().join("/");

function parseDmy(s: string): number | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  return m ? Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
}

/** Último lunes que merece la pena consultar: fin del cuatrimestre en curso (o del siguiente) más el periodo de exámenes. */
async function horizonMonday(first: number): Promise<number> {
  const minimum = first + (config.nexusWeeksFresh - 1) * WEEK_MS;
  const { effective } = await effectiveCalendar();
  const ends: number[] = [];
  for (const cal of Object.values(effective)) {
    for (const q of [cal.q1, cal.q2]) {
      const end = q ? parseDmy(q.end) : null;
      if (end !== null && end >= first) ends.push(end);
    }
  }
  if (ends.length === 0) return minimum;
  const quarterEnd = Math.min(...ends) + WEEKS_AFTER_QUARTER * WEEK_MS;
  return Math.min(Math.max(minimum, quarterEnd), first + (MAX_HORIZON_WEEKS - 1) * WEEK_MS);
}

const normAcronym = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase();

/** Ocupación de cada aula según los horarios PDF publicados, y el nombre con que aparece cada aula en ellos. */
async function pdfOccupancy(catalog: Catalog | null): Promise<{ uses: Map<string, RoomPdfUse[]>; names: Map<string, string> }> {
  const uses = new Map<string, RoomPdfUse[]>();
  const names = new Map<string, string>();
  const seenPdf = new Set<string>();
  const seenUse = new Set<string>();
  for (const g of catalog?.grados ?? []) {
    if (!g.academicYear) continue;
    for (const c of g.cursos) {
      for (const s of c.semestres) {
        for (const p of s.grupos) {
          // Un PDF compartido entre grados se cuenta una vez, enlazado al primer grado que lo publica.
          if (p.status !== "ok" || seenPdf.has(p.id)) continue;
          seenPdf.add(p.id);
          const sched = await readJsonIfExists<ParsedSchedule>(paths.scheduleFile(p.id));
          if (!sched) continue;
          const legend = new Map(sched.subjects.map((x) => [normAcronym(x.acronym), x.name]));
          for (const r of sched.rows) {
            const key = roomKey(r.room);
            if (!key) continue;
            const subject = legend.get(normAcronym(r.subject)) || r.subject;
            // La misma clase suele repetirse en los PDF de varios grupos (asignaturas comunes).
            const id = [key, g.academicYear, sched.cuatrimestre, r.day, r.hourStart, r.hourEnd, subject, r.group, r.weeks.join(".")].join("|");
            if (seenUse.has(id)) continue;
            seenUse.add(id);
            if (!names.has(key)) names.set(key, r.room.trim());
            const list = uses.get(key) ?? [];
            list.push({ day: r.day, hourStart: r.hourStart, hourEnd: r.hourEnd, weeks: r.weeks, subject, group: r.group, academicYear: g.academicYear, cuatrimestre: sched.cuatrimestre, href: `/grado/${g.slug}/${p.path}` });
            uses.set(key, list);
          }
        }
      }
    }
  }
  return { uses, names };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Instantánea de una semana para todas las aulas de Nexus, en lotes y en serie. Lanza si algún lote falla dos veces. */
async function fetchWeek(monday: number): Promise<RoomWeek> {
  let session = await NexusSession.open();
  const options = session.params.rooms;
  const keyByLabel = new Map(options.map((o) => [o.label, roomKey(splitRoomLabel(o.label).name)]));
  const rooms: Record<string, RoomSlot[]> = {};
  let hours: [number, number] | null = null;

  for (let i = 0; i < options.length; i += config.nexusBatch) {
    const batch = options.slice(i, i + config.nexusBatch);
    let report;
    try {
      report = await session.fetchWeek(batch.map((o) => o.id), dmy(monday));
    } catch (err) {
      log("rooms", `Semana ${ymd(monday)}, lote ${i / config.nexusBatch + 1}: ${(err as Error).message}; se reintenta`);
      await sleep(5000);
      session = await NexusSession.open();
      report = await session.fetchWeek(batch.map((o) => o.id), dmy(monday));
    }
    if (report.monday && report.monday !== ymd(monday)) throw new Error(`Nexus devolvió la semana ${report.monday} en vez de ${ymd(monday)}`);
    hours = hours ? [Math.min(hours[0], report.hours[0]), Math.max(hours[1], report.hours[1])] : report.hours;
    for (const t of report.tables) rooms[keyByLabel.get(t.label) ?? roomKey(splitRoomLabel(t.label).name)] = t.slots;
    await sleep(BATCH_PAUSE_MS);
  }
  const missing = options.filter((o) => !(keyByLabel.get(o.label)! in rooms)).length;
  if (missing > 0) log("rooms", `Semana ${ymd(monday)}: ${missing} aula(s) sin tabla en el informe`);
  return { version: 1, monday: ymd(monday), fetchedAt: new Date().toISOString(), hours: hours ?? [540, 1200], rooms };
}

function compareRooms(a: Room, b: Room): number {
  return a.name.localeCompare(b.name, "es", { numeric: true });
}

async function runRefreshRooms(opts: { all?: boolean }): Promise<RoomsStats> {
  const startedAt = Date.now();
  await ensureDir(paths.roomWeeksDir);
  const previous = await readJsonIfExists<RoomCatalog>(paths.rooms);
  const catalog = await readJsonIfExists<Catalog>(paths.catalog);

  // ---- 1. Ocupación según los PDF (siempre) ----
  const pdf = await pdfOccupancy(catalog);

  // ---- 2. Aulas de Nexus (o las de la última vez, si hoy no responde) ----
  let nexusRooms: Room[] = (previous?.rooms ?? []).filter((r) => r.nexus);
  let nexusAt = previous?.nexusAt ?? null;
  let nexusError: string | null = null;
  let nexusUp = false;
  if (config.nexusBaseUrl) {
    try {
      const session = await NexusSession.open();
      nexusRooms = session.params.rooms.map((o: NexusRoomOption) => {
        const { name, capacityLabel } = splitRoomLabel(o.label);
        return buildRoom(name, capacityLabel, { nexus: true, pdf: false });
      });
      nexusUp = true;
    } catch (err) {
      nexusError = (err as Error).message;
      log("rooms", `Nexus no disponible, se conserva lo anterior: ${nexusError}`);
    }
  } else {
    nexusRooms = [];
    nexusAt = null;
  }

  // ---- 3. Catálogo: aulas de Nexus + las que solo salen en los PDF ----
  const byKey = new Map(nexusRooms.map((r) => [r.key, { ...r, pdf: false }]));
  const nexusKeys = new Set(byKey.keys());
  const occupancy: Record<string, RoomPdfUse[]> = {};
  const pdfOnly: string[] = [];
  const aliases: Record<string, string> = {};
  for (const [key, uses] of pdf.uses) {
    const target = matchNexusKey(key, nexusKeys) ?? key;
    if (target !== key) aliases[key] = target;
    let room = byKey.get(target);
    if (!room) {
      room = buildRoom(pdf.names.get(key) ?? key, "", { nexus: false, pdf: true });
      byKey.set(target, room);
      pdfOnly.push(room.name);
    }
    room.pdf = true;
    (occupancy[target] ??= []).push(...uses);
  }
  const rooms = [...byKey.values()].sort(compareRooms);
  if (nexusKeys.size && pdfOnly.length) log("rooms", `${pdfOnly.length} aula(s) de los PDF no están en Nexus (solo se conoce su ocupación por clases): ${pdfOnly.sort().join(", ")}`);
  await writeJsonPublic(paths.roomsPdfOccupancy, { version: 1, generatedAt: new Date().toISOString(), rooms: occupancy } satisfies RoomPdfOccupancy);

  // ---- 4. Semanas ya publicadas; se olvidan las pasadas ----
  const first = currentMonday();
  const weeks: Record<string, string> = {};
  for (const [monday, at] of Object.entries(config.nexusBaseUrl ? (previous?.weeks ?? {}) : {})) {
    if (monday >= ymd(first)) weeks[monday] = at;
  }
  for (const file of await fs.readdir(paths.roomWeeksDir)) {
    const monday = file.slice(0, 10);
    if (!(monday in weeks)) await fs.rm(`${paths.roomWeeksDir}/${file}`, { force: true });
  }

  const stats: RoomsStats = { rooms: rooms.length, nexusRooms: nexusRooms.length, weeksFetched: [], weeksFailed: [], weeksPublished: 0, nexusError };
  const publish = async () => {
    stats.weeksPublished = Object.keys(weeks).length;
    await writeJsonPublic(paths.rooms, { version: 1, generatedAt: new Date().toISOString(), nexusAt, nexusError: stats.nexusError, rooms, aliases, weeks } satisfies RoomCatalog);
  };
  await publish();

  // ---- 5. Instantáneas semanales de Nexus ----
  if (nexusUp) {
    const last = await horizonMonday(first);
    const all: number[] = [];
    for (let m = first; m <= last; m += WEEK_MS) all.push(m);
    const fresh = all.slice(0, config.nexusWeeksFresh);
    // El resto, por turnos: primero las que nunca se han pedido y luego las más antiguas.
    const rest = all.slice(config.nexusWeeksFresh).sort((a, b) => (weeks[ymd(a)] ?? "").localeCompare(weeks[ymd(b)] ?? "") || a - b);
    const deadline = opts.all ? Infinity : startedAt + config.nexusBudgetMinutes * 60_000;
    let weekMs = 0;
    let failures = 0;
    log("rooms", `Nexus: ${nexusRooms.length} aulas, ${all.length} semanas hasta el ${ymd(last)}`);

    for (const monday of [...fresh, ...rest]) {
      const optional = !fresh.includes(monday);
      if (optional && Date.now() + weekMs > deadline) break;
      const t0 = Date.now();
      try {
        const week = await fetchWeek(monday);
        await writeJsonPublic(paths.roomWeekFile(week.monday), week);
        weeks[week.monday] = week.fetchedAt;
        nexusAt = week.fetchedAt;
        stats.weeksFetched.push(week.monday);
        weekMs = Date.now() - t0;
        failures = 0;
        await publish();
        log("rooms", `Semana ${week.monday} lista en ${Math.round(weekMs / 1000)} s`);
      } catch (err) {
        stats.weeksFailed.push(ymd(monday));
        stats.nexusError = (err as Error).message;
        log("rooms", `Semana ${ymd(monday)} falló (se conserva la anterior): ${stats.nexusError}`);
        if (++failures >= 2) {
          log("rooms", "Dos semanas seguidas con error: se deja para la próxima actualización");
          break;
        }
      }
    }
    await publish();
  }

  log("rooms", `Fin: ${stats.rooms} aulas (${stats.nexusRooms} de Nexus), ${stats.weeksFetched.length} semana(s) consultada(s), ${stats.weeksPublished} publicada(s)${stats.nexusError ? `, último error: ${stats.nexusError}` : ""}`);
  return stats;
}

import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { GisClient } from "../gis/client.js";
import { GIS_BUILDINGS, matchRooms } from "../gis/match.js";
import type { GisLine, GisRawSpace, GisRoomDetail } from "../gis/parse.js";
import { boundsOf, buildFloorPlan } from "../gis/plan.js";
import { log } from "../log.js";
import { paths } from "../paths.js";
import type { GisBuilding, GisIndex, GisRoomInfo, Room, RoomCatalog } from "../types.js";
import { ensureDir, hoursSince, readJsonIfExists, sha256, writeFileAtomic, writeJsonPublic } from "../util.js";

/**
 * Planos y ubicación de las aulas a partir del GIS de la Universidad (ver gis/client.ts). Dos pasos separados:
 *
 *  1. **Descarga** (cada `GIS_REFRESH_DAYS` días, el GIS casi no cambia): plantas, estancias y plano base de cada
 *     edificio de aulas, y la ficha (superficie, capacidad) de las estancias emparejadas. Se guarda tal cual en
 *     `DATA_DIR/gis/cache.json`, que no se sirve: los nombres de las estancias incluyen despachos.
 *  2. **Publicación**: empareja las aulas de `rooms.json` con sus estancias y escribe `public/gis/`. Es barata y
 *     se repite cuando cambia el catálogo de aulas.
 *
 * Si el GIS falla se conserva lo ya descargado. Sin `GIS_BASE_URL` se retira todo lo publicado.
 */

/** Espera tras un fallo antes de volver a molestar al GIS (una descarga completa son decenas de peticiones). */
const RETRY_HOURS = 6;
const MAX_DETAIL_FAILURES = 3;

interface CachedBuilding {
  floors: Array<{ floor: string; spaces: GisRawSpace[]; walls: GisLine[] }>;
}

interface Cache {
  version: 1;
  /** Código GIS del edificio -> sus plantas. */
  buildings: Record<string, CachedBuilding>;
  /** `GisRawSpace.id` -> ficha. */
  details: Record<string, GisRoomDetail & { at: string }>;
}

/** Fichero pequeño aparte para decidir si toca sin leer la caché entera. */
interface Meta {
  /** Última descarga completa de planos. */
  fetchedAt: string | null;
  attemptAt: string | null;
  error: string | null;
}

export interface GisStats {
  enabled: boolean;
  downloaded: boolean;
  floors: number;
  rooms: number;
  details: number;
  error: string | null;
}

let running: Promise<GisStats> | null = null;

export function isGisRefreshRunning(): boolean {
  return running !== null;
}

/** Lanza (o se une a) una actualización del GIS. `force` vuelve a descargarlo todo aunque no toque. */
export function refreshGis(opts: { force?: boolean } = {}): Promise<GisStats> {
  if (!running) {
    running = runRefreshGis(opts).finally(() => {
      running = null;
    });
  }
  return running;
}

const readMeta = async (): Promise<Meta> => (await readJsonIfExists<Meta>(paths.gisMeta)) ?? { fetchedAt: null, attemptAt: null, error: null };

const isStale = (iso: string | null | undefined) => hoursSince(iso) >= config.gisRefreshDays * 24;

async function readOverrides(): Promise<Record<string, string | null>> {
  const file = (await readJsonIfExists<Record<string, unknown>>(config.gisRoomsPath)) ?? {};
  const out: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(file)) {
    if (!key.startsWith("_") && (value === null || typeof value === "string")) out[key] = value;
  }
  return out;
}

/** Cambia si cambian las aulas del catálogo o las correcciones manuales: entonces hay que volver a publicar. */
function signatureOf(rooms: Room[], overrides: Record<string, string | null>): string {
  return sha256(JSON.stringify([rooms.map((r) => [r.key, r.shortName, r.building?.name ?? ""]), overrides])).slice(0, 16);
}

/** ¿Tiene algo que hacer `refreshGis` ahora? Lo pregunta el planificador cada pocos minutos. */
export async function isGisDue(): Promise<boolean> {
  const index = await readJsonIfExists<GisIndex>(paths.gisIndex);
  if (!config.gisBaseUrl) return index !== null;
  const rooms = await readJsonIfExists<RoomCatalog>(paths.rooms);
  if (!rooms) return false;
  const meta = await readMeta();
  const mayRetry = hoursSince(meta.attemptAt) >= RETRY_HOURS;
  if (index && index.signature !== signatureOf(rooms.rooms, await readOverrides())) return true;
  return mayRetry && (!index || meta.error !== null || isStale(meta.fetchedAt));
}

async function download(client: GisClient, cache: Cache): Promise<string[]> {
  const errors: string[] = [];
  for (const building of Object.values(GIS_BUILDINGS)) {
    try {
      const floors: CachedBuilding["floors"] = [];
      for (const floor of await client.floors(building)) {
        const spaces = await client.spaces(building, floor);
        if (spaces.length === 0) continue;
        floors.push({ floor, spaces, walls: await client.walls(building, floor) });
      }
      if (floors.length === 0) throw new Error("ninguna planta trae estancias");
      cache.buildings[building] = { floors };
      log("gis", `Edificio ${building}: ${floors.length} planta(s), ${floors.reduce((n, f) => n + f.spaces.length, 0)} estancias`);
    } catch (err) {
      const message = `Edificio ${building}: ${(err as Error).message}`;
      errors.push(message);
      log("gis", `${message} (se conserva lo anterior)`);
      // Dos edificios seguidos sin respuesta: el GIS está caído, no se insiste.
      if (errors.length >= 2) break;
    }
  }
  return errors;
}

async function runRefreshGis(opts: { force?: boolean }): Promise<GisStats> {
  const stats: GisStats = { enabled: !!config.gisBaseUrl, downloaded: false, floors: 0, rooms: 0, details: 0, error: null };
  if (!config.gisBaseUrl) {
    await fs.rm(paths.gisDir, { recursive: true, force: true });
    return stats;
  }
  const catalog = await readJsonIfExists<RoomCatalog>(paths.rooms);
  if (!catalog) {
    log("gis", "Aún no hay catálogo de aulas (npm run refresh:rooms): no se hace nada");
    return stats;
  }

  const cache = (await readJsonIfExists<Cache>(paths.gisCache)) ?? { version: 1, buildings: {}, details: {} };
  const meta = await readMeta();
  const saveCache = () => writeFileAtomic(paths.gisCache, JSON.stringify(cache));
  const client = new GisClient();
  const mayUseNetwork = opts.force || hoursSince(meta.attemptAt) >= RETRY_HOURS;
  const errors: string[] = [];

  // ---- 1. Planos ----
  if (mayUseNetwork && (opts.force || isStale(meta.fetchedAt))) {
    meta.attemptAt = new Date().toISOString();
    const failed = await download(client, cache);
    errors.push(...failed);
    if (failed.length === 0) {
      meta.fetchedAt = meta.attemptAt;
      stats.downloaded = true;
    }
    await saveCache();
  }

  const floors = Object.values(cache.buildings).flatMap((b) => b.floors);
  if (floors.length === 0) {
    meta.error = errors[0] ?? meta.error;
    await writeFileAtomic(paths.gisMeta, JSON.stringify(meta));
    stats.error = meta.error;
    return stats;
  }

  // ---- 2. Emparejar aulas ----
  const overrides = await readOverrides();
  const { matches, problems } = matchRooms(catalog.rooms.map((r) => r.key), floors.flatMap((f) => f.spaces), overrides);
  for (const p of problems) log("gis", p);

  // ---- 3. Fichas de las estancias emparejadas que falten o estén viejas ----
  if (mayUseNetwork) {
    const pending = [...matches.values()].filter((s) => {
      const known = cache.details[s.id];
      return !known || opts.force || isStale(known.at);
    });
    if (pending.length) {
      meta.attemptAt = new Date().toISOString();
      log("gis", `Consultando ${pending.length} ficha(s) de aulas`);
      let failures = 0;
      for (const [i, space] of pending.entries()) {
        try {
          cache.details[space.id] = { ...(await client.detail(space.id)), at: new Date().toISOString() };
          failures = 0;
        } catch (err) {
          errors.push(`Ficha ${space.code}: ${(err as Error).message}`);
          log("gis", errors[errors.length - 1]!);
          if (++failures >= MAX_DETAIL_FAILURES) break;
        }
        if ((i + 1) % 25 === 0) await saveCache();
      }
      await saveCache();
    }
  }

  // ---- 4. Publicar ----
  await ensureDir(paths.gisPlanDir);
  const byCode = new Map<string, { key: string; label: string }>();
  for (const room of catalog.rooms) {
    const space = matches.get(room.key);
    // Si dos claves caen en la misma estancia, el plano enlaza la primera.
    if (space && !byCode.has(space.code)) byCode.set(space.code, { key: room.key, label: room.shortName });
  }

  const buildings: GisBuilding[] = [];
  const published = new Set<string>();
  for (const [code, gisCode] of Object.entries(GIS_BUILDINGS)) {
    const cached = cache.buildings[gisCode];
    if (!cached) continue;
    const name = catalog.rooms.find((r) => r.building?.code === code)?.building?.name ?? code;
    buildings.push({ code, name, floors: cached.floors.map((f) => f.floor) });
    for (const f of cached.floors) {
      // Cada planta se encuadra a sí misma: las altas son mucho más pequeñas que la planta baja.
      const box = boundsOf(f.spaces);
      if (!box) continue;
      const file = paths.gisPlanFile(code, f.floor);
      await writeJsonPublic(file, buildFloorPlan(code, f.floor, box, f.spaces, f.walls, byCode));
      published.add(path.basename(file));
    }
  }
  for (const file of await fs.readdir(paths.gisPlanDir)) {
    if (!published.has(file.replace(/\.gz$/, ""))) await fs.rm(path.join(paths.gisPlanDir, file), { force: true });
  }

  const rooms: Record<string, GisRoomInfo> = {};
  for (const [key, space] of matches) {
    const code = key.slice(0, 2);
    const parts = space.code.split(".");
    const building = cache.buildings[parts[2]!]!;
    const modules = new Set(building.floors.flatMap((f) => f.spaces.map((s) => s.code.split(".")[3])));
    const detail = cache.details[space.id];
    rooms[key] = {
      code: space.code,
      building: code,
      floor: building.floors.find((f) => f.spaces.some((s) => s.code === space.code))!.floor,
      module: modules.size > 1 ? String(Number(parts[3])) : null,
      surface: detail?.surface ?? null,
      capacity: detail?.capacity ?? null,
    };
  }

  meta.error = errors[0] ?? (mayUseNetwork ? null : meta.error);
  await writeFileAtomic(paths.gisMeta, JSON.stringify(meta));
  await writeJsonPublic(paths.gisIndex, {
    version: 1,
    generatedAt: new Date().toISOString(),
    fetchedAt: meta.fetchedAt ?? meta.attemptAt ?? new Date().toISOString(),
    baseUrl: config.gisBaseUrl,
    buildings,
    rooms,
    signature: signatureOf(catalog.rooms, overrides),
  } satisfies GisIndex);

  const unmatched = catalog.rooms.filter((r) => !matches.has(r.key)).map((r) => r.name);
  if (unmatched.length) log("gis", `${unmatched.length} aula(s) sin plano (corregibles en config/gis-rooms.json): ${unmatched.join(", ")}`);
  stats.floors = published.size;
  stats.rooms = matches.size;
  stats.details = [...matches.values()].filter((s) => cache.details[s.id]).length;
  stats.error = meta.error;
  log("gis", `Fin: ${stats.floors} planos, ${stats.rooms} de ${catalog.rooms.length} aulas situadas, ${stats.details} fichas${stats.error ? `, último error: ${stats.error}` : ""}`);
  return stats;
}

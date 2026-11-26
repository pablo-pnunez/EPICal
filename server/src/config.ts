import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });

function num(name: string, def: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} debe ser un número (recibido "${raw}")`);
  return n;
}

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(root, p);
}

export const config = {
  root,
  port: num("PORT", 8080),
  host: process.env.HOST ?? "0.0.0.0",
  dataDir: resolveFromRoot(process.env.DATA_DIR ?? "./data"),
  refreshHours: num("REFRESH_HOURS", 24),
  fullVerifyDays: num("FULL_VERIFY_DAYS", 7),
  scrapeConcurrency: Math.max(1, num("SCRAPE_CONCURRENCY", 3)),
  baseUrl: (process.env.EPI_BASE_URL ?? "https://epigijon.uniovi.es").replace(/\/$/, ""),
  pythonBin: resolveFromRoot(process.env.PYTHON_BIN ?? "./engine/.venv/bin/python"),
  engineDir: path.join(root, "engine"),
  academicCalendarPath: resolveFromRoot(process.env.ACADEMIC_CALENDAR ?? "./config/academic-calendar.json"),
  webDir: path.join(root, "web", "dist"),
  adminToken: process.env.ADMIN_TOKEN ?? "",
  /** Nexus (reservas de aulas de la EPI). Vacío = desactivado: la ocupación de aulas sale solo de los PDF. */
  nexusBaseUrl: (process.env.NEXUS_BASE_URL ?? "").replace(/\/$/, ""),
  /** Semanas (desde la actual) cuya ocupación se vuelve a pedir a Nexus en cada actualización. */
  nexusWeeksFresh: Math.max(1, num("NEXUS_WEEKS_FRESH", 4)),
  /** Minutos máximos de consultas a Nexus por actualización; las semanas lejanas se renuevan por turnos con lo que sobre. */
  nexusBudgetMinutes: Math.max(1, num("NEXUS_BUDGET_MINUTES", 40)),
  /** Aulas por petición a Nexus (con lotes grandes no responde). */
  nexusBatch: Math.min(15, Math.max(1, num("NEXUS_BATCH", 8))),
  /** GIS de la Universidad (planos, ubicación y superficie de las aulas). Vacío = desactivado. */
  gisBaseUrl: (process.env.GIS_BASE_URL ?? "").replace(/\/$/, ""),
  /** Cada cuántos días se vuelven a descargar los planos y fichas del GIS. */
  gisRefreshDays: Math.max(1, num("GIS_REFRESH_DAYS", 30)),
  /** Correcciones manuales opcionales del emparejamiento aula -> estancia del GIS. */
  gisRoomsPath: resolveFromRoot(process.env.GIS_ROOMS ?? "./config/gis-rooms.json"),
};

export type Config = typeof config;

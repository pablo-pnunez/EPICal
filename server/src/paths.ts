import path from "node:path";
import { config } from "./config.js";

/** Distribución de la carpeta de datos (DATA_DIR). Todo lo que hay bajo `public/` se sirve tal cual por HTTP. */
export const paths = {
  state: path.join(config.dataDir, "state.json"),
  pdfDir: path.join(config.dataDir, "pdf"),
  tmpDir: path.join(config.dataDir, "tmp"),
  excelCache: path.join(config.dataDir, "excel-cache"),
  publicDir: path.join(config.dataDir, "public"),
  catalog: path.join(config.dataDir, "public", "catalog.json"),
  scheduleDir: path.join(config.dataDir, "public", "schedules"),
  status: path.join(config.dataDir, "public", "status.json"),
  changes: path.join(config.dataDir, "public", "changes.json"),
  subjectIndex: path.join(config.dataDir, "public", "subjects-index.json"),
  pdfFile: (id: string) => path.join(config.dataDir, "pdf", `${id}.pdf`),
  scheduleFile: (id: string) => path.join(config.dataDir, "public", "schedules", `${id}.json`),
  examPdfDir: path.join(config.dataDir, "exam-pdf"),
  examDir: path.join(config.dataDir, "public", "exams"),
  examPdfFile: (id: string) => path.join(config.dataDir, "exam-pdf", `${id}.pdf`),
  examFile: (id: string) => path.join(config.dataDir, "public", "exams", `${id}.json`),
  rooms: path.join(config.dataDir, "public", "rooms", "rooms.json"),
  roomsPdfOccupancy: path.join(config.dataDir, "public", "rooms", "pdf-occupancy.json"),
  roomWeeksDir: path.join(config.dataDir, "public", "rooms", "weeks"),
  /** `monday` = "aaaa-mm-dd" */
  roomWeekFile: (monday: string) => path.join(config.dataDir, "public", "rooms", "weeks", `${monday}.json`),
  /** Lo descargado del GIS, sin publicar (trae nombres de despachos). */
  gisCache: path.join(config.dataDir, "gis", "cache.json"),
  gisMeta: path.join(config.dataDir, "gis", "meta.json"),
  gisDir: path.join(config.dataDir, "public", "gis"),
  gisIndex: path.join(config.dataDir, "public", "gis", "index.json"),
  gisPlanDir: path.join(config.dataDir, "public", "gis", "plans"),
  gisPlanFile: (building: string, floor: string) => path.join(config.dataDir, "public", "gis", "plans", `${building}-${floor}.json`),
};

/** Los ids salen de la URL del PDF (uuid de Liferay) o de un hash; nunca se aceptan otros caracteres (evita path traversal). */
export const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

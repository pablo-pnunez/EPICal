import { load } from "cheerio";

/** Lectura de lo que devuelve el GIS (ver client.ts): páginas HTML y GeoJSON. Sin red: se prueba con gis.test.ts. */

/** Coordenadas del plano en metros, locales de cada edificio (NO son geográficas aunque el visor las llame EPSG:23030). */
export type GisPoint = [number, number];
export type GisLine = GisPoint[];

export interface GisRawSpace {
  /** Código de la estancia, p.ej. "02.01.08.00.P0.00.04": es el de los enlaces al visor. */
  code: string;
  /** Identificador numérico de su ficha. */
  id: string;
  /** Código de uso del GIS: 1101 aula, 1103 aula de informática, 19xx circulación, 22xx aseos… */
  use: number;
  /** Nombre tal cual. Solo sirve para emparejar: NO se publica (los despachos llevan nombres de personas). */
  name: string;
  /** Polígonos; cada uno es [contorno, ...huecos]. */
  polygons: GisLine[][];
}

export interface GisRoomDetail {
  /** m², con un decimal. */
  surface: number | null;
  capacity: number | null;
}

/** Botones de planta del visor, que salen de arriba abajo: se devuelven de abajo arriba y sin repetir. */
export function parseFloorButtons(html: string): string[] {
  const $ = load(html);
  const floors = $(".bPlanta")
    .toArray()
    .map((el) => $(el).text().trim().toUpperCase())
    .filter((f) => /^[A-Z0-9]{2}$/.test(f));
  return [...new Set(floors)].reverse();
}

export function parseRoomDetail(html: string): GisRoomDetail {
  const $ = load(html);
  const field = (label: string) =>
    $("td.ColumnaNombres")
      .filter((_, td) => $(td).text().replace(/\s+/g, " ").trim() === label)
      .first()
      .next("td")
      .text()
      .replace(/\s+/g, " ")
      .trim();
  const surface = /^([\d.]+)\s*m/.exec(field("Superficie"))?.[1];
  // "Aula (96)", "Laboratorio (0)"...: 0 significa que no consta.
  const capacity = /\((\d+)\)$/.exec(field("Uso (capacidad)"))?.[1];
  return {
    surface: surface && Number(surface) > 0 ? Math.round(Number(surface) * 10) / 10 : null,
    capacity: capacity && Number(capacity) > 0 ? Number(capacity) : null,
  };
}

interface Feature {
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

function features(json: unknown): Feature[] {
  const list = (json as { features?: unknown } | null)?.features;
  if (!Array.isArray(list)) throw new Error("El GeoJSON del GIS no trae «features»");
  return list as Feature[];
}

const isPoint = (p: unknown): p is number[] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Línea redondeada a decímetros (de sobra para un plano) y sin puntos repetidos. */
function toLine(raw: unknown): GisLine {
  const line: GisLine = [];
  if (!Array.isArray(raw)) return line;
  for (const p of raw) {
    if (!isPoint(p)) continue;
    const point: GisPoint = [Math.round(p[0]! * 10) / 10, Math.round(p[1]! * 10) / 10];
    const last = line[line.length - 1];
    if (!last || last[0] !== point[0] || last[1] !== point[1]) line.push(point);
  }
  return line;
}

export function parseSpaces(json: unknown): GisRawSpace[] {
  const out: GisRawSpace[] = [];
  for (const f of features(json)) {
    const p = f.properties ?? {};
    const code = String(p.etiq ?? "").trim();
    const id = String(p.codest ?? "").trim();
    if (!/^\d\d(\.[A-Z0-9]+)+$/i.test(code) || !/^\d+$/.test(id)) continue;
    const g = f.geometry;
    const raw = g?.type === "MultiPolygon" ? g.coordinates : g?.type === "Polygon" ? [g.coordinates] : [];
    const polygons = (Array.isArray(raw) ? raw : [])
      .map((poly) => (Array.isArray(poly) ? poly.map(toLine).filter((ring) => ring.length >= 3) : []))
      .filter((rings) => rings.length > 0);
    if (polygons.length === 0) continue;
    out.push({ code, id, use: Number(p.iduso) || 0, name: String(p.nombre ?? "").trim(), polygons });
  }
  return out;
}

export function parseWalls(json: unknown): GisLine[] {
  const out: GisLine[] = [];
  for (const f of features(json)) {
    const g = f.geometry;
    const raw = g?.type === "MultiLineString" ? g.coordinates : g?.type === "LineString" ? [g.coordinates] : [];
    for (const part of Array.isArray(raw) ? raw : []) {
      const line = toLine(part);
      if (line.length >= 2) out.push(line);
    }
  }
  return out;
}

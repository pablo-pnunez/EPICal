import type { GisFloorPlan, GisSpace, GisSpaceKind } from "../types.js";
import type { GisLine, GisPoint, GisRawSpace } from "./parse.js";

/**
 * Convierte las estancias y líneas del GIS (metros, eje Y hacia arriba) en un plano listo para dibujar en SVG:
 * enteros en decímetros y eje Y hacia abajo.
 */

/** [minX, minY, maxX, maxY] en metros. */
export type Box = [number, number, number, number];

const MARGIN_M = 2;

export function boundsOf(spaces: GisRawSpace[]): Box | null {
  let box: Box | null = null;
  for (const s of spaces) {
    for (const rings of s.polygons) {
      for (const [x, y] of rings[0]!) {
        box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
      }
    }
  }
  return box ? [box[0] - MARGIN_M, box[1] - MARGIN_M, box[2] + MARGIN_M, box[3] + MARGIN_M] : null;
}

type Project = (p: GisPoint) => GisPoint;

const projector = (box: Box): Project => ([x, y]) => [Math.round((x - box[0]) * 10), Math.round((box[3] - y) * 10)];

/** Trozo de `path` con coordenadas relativas (mucho más corto que absolutas). */
function pathOf(line: GisLine, project: Project, close: boolean): string {
  let [px, py] = project(line[0]!);
  let d = `M${px} ${py}`;
  const steps: string[] = [];
  for (let i = 1; i < line.length; i++) {
    const [x, y] = project(line[i]!);
    if (x === px && y === py) continue;
    steps.push(`${x - px} ${y - py}`);
    [px, py] = [x, y];
  }
  if (steps.length) d += `l${steps.join(" ").replace(/ -/g, "-")}`;
  return close ? `${d}z` : d;
}

/** Distancia de un punto al borde del polígono: positiva dentro, negativa fuera. */
function signedDistance(x: number, y: number, rings: GisLine[]): number {
  let inside = false;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
  }
  return inside ? best : -best;
}

function ringArea(ring: GisLine): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  return Math.abs(sum / 2);
}

/**
 * Punto interior más alejado del borde (donde cabe mejor un rótulo) del mayor polígono, y esa distancia.
 * Rejilla que se va afinando: aproximado, pero de sobra para colocar un texto en aulas con forma de sector o de L.
 */
export function labelPoint(polygons: GisLine[][]): { at: GisPoint; radius: number } {
  const rings = [...polygons].sort((a, b) => ringArea(b[0]!) - ringArea(a[0]!))[0]!;
  const xs = rings[0]!.map((p) => p[0]);
  const ys = rings[0]!.map((p) => p[1]);
  let [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  let best: GisPoint = [(x0 + x1) / 2, (y0 + y1) / 2];
  let radius = signedDistance(best[0], best[1], rings);
  for (let round = 0; round < 3; round++) {
    const stepX = (x1 - x0) / 12;
    const stepY = (y1 - y0) / 12;
    for (let i = 0; i <= 12; i++) {
      for (let j = 0; j <= 12; j++) {
        const x = x0 + i * stepX;
        const y = y0 + j * stepY;
        const d = signedDistance(x, y, rings);
        if (d > radius) [best, radius] = [[x, y], d];
      }
    }
    [x0, y0, x1, y1] = [best[0] - stepX, best[1] - stepY, best[0] + stepX, best[1] + stepY];
  }
  return { at: best, radius: Math.max(0, radius) };
}

/** Clase de estancia y rótulo genérico según el código de uso del GIS. Nunca se publica el nombre del GIS. */
export function classifyUse(use: number): { kind: GisSpaceKind; label?: string } {
  if (use === 1905) return { kind: "paso", label: "Escalera" };
  if (use === 1907) return { kind: "paso", label: "Ascensor" };
  if (Math.floor(use / 100) === 19) return { kind: "paso" };
  if (use === 2201) return { kind: "aseo", label: "Aseo H" };
  if (use === 2202) return { kind: "aseo", label: "Aseo M" };
  if (use === 2203) return { kind: "aseo", label: "Aseo accesible" };
  if (Math.floor(use / 100) === 22) return { kind: "aseo", label: "Aseos" };
  const common: Record<number, string> = { 1003: "Conserjería", 1301: "Biblioteca", 1302: "Sala de lectura", 1401: "Cafetería", 1404: "Comedor", 1406: "Reprografía" };
  return common[use] ? { kind: "comun", label: common[use] } : { kind: "otro" };
}

export function buildFloorPlan(
  building: string,
  floor: string,
  box: Box,
  spaces: GisRawSpace[],
  walls: GisLine[],
  /** Código de estancia -> clave y nombre corto del aula del catálogo que hay en ella. */
  rooms: Map<string, { key: string; label: string }>
): GisFloorPlan {
  const project = projector(box);
  const inside = (line: GisLine) => line.some(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
  const area = (s: GisRawSpace) => s.polygons.reduce((sum, rings) => sum + ringArea(rings[0]!), 0);
  // De mayor a menor, para que lo pequeño (aseos dentro de un vestíbulo) quede encima.
  const out: GisSpace[] = [...spaces]
    .sort((a, b) => area(b) - area(a))
    .map((s) => {
      const path = s.polygons.map((rings) => rings.map((ring) => pathOf(ring, project, true)).join("")).join("");
      const room = rooms.get(s.code);
      const { kind, label } = room ? { kind: "aula" as const, label: room.label } : classifyUse(s.use);
      const space: GisSpace = { kind, path };
      if (room) space.room = room.key;
      if (label) {
        const point = labelPoint(s.polygons);
        space.label = label;
        space.at = project(point.at);
        space.radius = Math.round(point.radius * 10);
      }
      return space;
    });
  return {
    version: 1,
    building,
    floor,
    width: Math.round((box[2] - box[0]) * 10),
    height: Math.round((box[3] - box[1]) * 10),
    spaces: out,
    walls: walls.filter(inside).map((line) => pathOf(line, project, false)).join(""),
  };
}

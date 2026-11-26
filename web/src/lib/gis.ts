/** Ubicación de las aulas según el GIS de la Universidad (lo publica server/src/pipeline/gis.ts). */

import type { GisIndex, Room, RoomCatalog } from "../types";

/**
 * Completa el catálogo de aulas con la ficha del GIS. Las plazas del GIS solo rellenan las que no da Nexus:
 * no siempre coinciden, y las de Nexus son las que mandan.
 */
export function withGis(catalog: RoomCatalog, gis: GisIndex | null): RoomCatalog {
  if (!gis) return catalog;
  return {
    ...catalog,
    rooms: catalog.rooms.map((room): Room => {
      const info = gis.rooms[room.key];
      if (!info) return room;
      const fill = room.seats === null && info.capacity !== null;
      return { ...room, gis: info, seats: fill ? info.capacity : room.seats, seatsFromGis: fill };
    }),
  };
}

export function floorName(floor: string): string {
  if (floor === "BC") return "Bajo cubierta";
  if (floor === "CU") return "Cubierta";
  if (floor === "P0") return "Planta baja";
  const m = /^([PS])(\d+)$/.exec(floor);
  if (!m) return floor;
  if (m[1] === "P") return `Planta ${m[2]}`;
  return m[2] === "1" ? "Sótano" : `Sótano ${m[2]}`;
}

/** "Módulo 8 · Planta baja"; vacío si no se sabe dónde está. */
export function roomPlace(room: Room): string {
  if (!room.gis) return "";
  return [room.gis.module === null ? null : `Módulo ${room.gis.module}`, floorName(room.gis.floor)].filter(Boolean).join(" · ");
}

/** El visor de planos del GIS con esa estancia resaltada (tarda unos segundos en cargar). */
export function gisViewerUrl(gis: GisIndex, code: string): string {
  return `${gis.baseUrl}/GISUniovi/GeoLoc.do?codEspacio=${encodeURIComponent(code)}`;
}

/** Vista de plano de /aulas en un edificio y planta. */
export function planHref(building: string, floor: string): string {
  return `/aulas?vista=plano&e=${encodeURIComponent(building)}&planta=${encodeURIComponent(floor)}`;
}

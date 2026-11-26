import type { Room, RoomType } from "../types.js";

/**
 * Descompone el nombre y el texto de capacidad que Nexus pone en cada opción del desplegable de aulas
 * ("AN-B1 (20 PC)", "EP-A2 (163 y 2 discapac)"...). Variantes reales vistas (curso 2026-2027, 112 aulas):
 *   "164"                 -> teoría, 164 plazas
 *   "20 PC" / "30 MACs"   -> laboratorio
 *   "16 PC Libre Acceso"  -> laboratorio de libre acceso
 *   "36 configurables"    -> teoría con mobiliario reconfigurable
 *   "59 y 2 discapac" / "177 y 2 discap" -> plazas + plazas para discapacitados
 *   "230 y 1m"            -> la "m" no está clara: va tal cual a `unparsedNote`
 *   ""                    -> sin capacidad (Campo de Drones, CUBO, DO-6-1-xx Exp Graf)
 */

const BUILDINGS: Record<string, string> = {
  AN: "Aulario Norte",
  AS: "Aulario Sur",
  DE: "Departamental Este",
  DO: "Departamental Oeste",
  EP: "Escuela Politécnica",
};

/** Salas que no son aulas de docencia aunque tengan plazas: juntas, reuniones, grados, actos, exámenes, proyectos. */
const NON_TEACHING_NAME = /\b(sala|sal[oó]n|ex[aá]m)/i;

/**
 * Clave estable de un aula: sin tildes, en mayúsculas, con los puntos del PDF convertidos a los guiones de
 * Nexus ("EP-0.8.07A" -> "EP-0-8-07A") y sin espacios sobrantes. `web/src/lib/rooms.ts` tiene una copia.
 */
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

/** Nombres de aula de los PDF que Nexus llama de otra forma (clave PDF -> clave Nexus). */
const PDF_ALIASES: Record<string, string> = {
  "AN-GRADOS": "AN-SALA DE GRADOS",
  "AS-JUNTAS": "AS-SALA DE JUNTAS",
  "EP-PROY": "EP-SALA DE PROYECTOS",
};

/**
 * Clave de Nexus que corresponde a un aula de un PDF, o null si Nexus no la gestiona (laboratorios de
 * departamento). Además de la igualdad y los alias, casa "DO-6-1-22" con "DO-6-1-22 EXP GRAF" (Nexus añade
 * una coletilla al nombre) siempre que solo haya un candidato.
 */
export function matchNexusKey(pdfKey: string, nexusKeys: ReadonlySet<string>): string | null {
  if (nexusKeys.has(pdfKey)) return pdfKey;
  const alias = PDF_ALIASES[pdfKey];
  if (alias && nexusKeys.has(alias)) return alias;
  const prefixed = [...nexusKeys].filter((k) => k.startsWith(`${pdfKey} `));
  return prefixed.length === 1 ? prefixed[0]! : null;
}

/** "AS-Aula Magna (125)" -> nombre y texto de capacidad. Sin paréntesis final, todo es nombre. */
export function splitRoomLabel(label: string): { name: string; capacityLabel: string } {
  const text = label.replace(/\s+/g, " ").trim();
  const m = /^(.*)\(([^)]*)\)$/.exec(text);
  if (!m) return { name: text, capacityLabel: "" };
  return { name: m[1]!.trim(), capacityLabel: m[2]!.replace(/\s+/g, " ").trim() };
}

type Capacity = Pick<Room, "seats" | "accessibleSeats" | "computerType" | "configurable" | "freeAccess" | "unparsedNote">;

export function parseCapacityLabel(label: string): Capacity {
  const result: Capacity = { seats: null, accessibleSeats: null, computerType: null, configurable: false, freeAccess: false, unparsedNote: null };
  let rest = label.trim();

  const seats = /^(\d+)\s*/.exec(rest);
  if (seats) {
    result.seats = Number(seats[1]);
    rest = rest.slice(seats[0].length);
  }
  const take = (re: RegExp, apply: (m: RegExpExecArray) => void) => {
    const m = re.exec(rest);
    if (!m) return;
    apply(m);
    rest = (rest.slice(0, m.index) + rest.slice(m.index + m[0].length)).trim();
  };
  take(/\bMACs?\b/i, () => (result.computerType = "MAC"));
  take(/\bPCs?\b/i, () => (result.computerType = "PC"));
  take(/\blibre\s+acceso\b/i, () => (result.freeAccess = true));
  take(/\bconfigurables?\b/i, () => (result.configurable = true));
  take(/\by\s+(\d+)\s*discap\w*/i, (m) => (result.accessibleSeats = Number(m[1])));

  if (rest) result.unparsedNote = rest;
  return result;
}

function classify(name: string, capacity: Capacity): RoomType {
  if (capacity.computerType) return "laboratorio";
  if (capacity.seats === null || NON_TEACHING_NAME.test(name)) return "otro";
  return "teoria";
}

/** Ficha completa de un aula a partir de su nombre y su texto de capacidad. */
export function buildRoom(name: string, capacityLabel: string, flags: { nexus: boolean; pdf: boolean }): Room {
  const dash = name.indexOf("-");
  const code = dash > 0 ? name.slice(0, dash).toUpperCase() : "";
  const buildingName = BUILDINGS[code];
  const capacity = parseCapacityLabel(capacityLabel);
  return {
    key: roomKey(name),
    name,
    capacityLabel,
    building: buildingName ? { code, name: buildingName } : null,
    shortName: buildingName ? name.slice(dash + 1).trim() : name,
    type: classify(name, capacity),
    ...capacity,
    ...flags,
  };
}

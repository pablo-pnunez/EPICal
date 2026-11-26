import type { GisRawSpace } from "./parse.js";

/**
 * Empareja las aulas del catálogo (clave = `roomKey`, p.ej. "EP-0-8-05") con las estancias del GIS, que las
 * llaman de otra manera ("Aula 0.8.05"). Solo se empareja cuando hay un único candidato claro: es preferible
 * un aula sin plano a señalar la que no es. Lo que falle se corrige a mano en config/gis-rooms.json.
 */

/** Prefijo de edificio de las aulas -> código del edificio en el GIS (campus de Gijón). */
export const GIS_BUILDINGS: Record<string, string> = { AN: "01", AS: "02", DE: "04", DO: "05", EP: "08" };

/** Aulas cuyo nombre en el GIS no se deduce del nuestro: clave -> nombre GIS normalizado. */
const NAME_ALIASES: Record<string, string> = {
  "EP-AULA DE EXAMENES": "AULA DE EXAMENES 1",
  "EP-AULA EXAM2": "AULA DE EXAMENES 2",
};

/** Estancias que comparten nombre con un aula sin serlo. */
const NOT_THE_ROOM = /ANEXO|ALMACEN|ACCESO|PASILLO|VESTIBULO|ANTESALA|DESPACHO/;

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/\s+/g, " ").trim();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Condición que debe cumplir el nombre GIS (normalizado) del aula `code`-`rest`. */
function nameTest(code: string, rest: string): (name: string) => boolean {
  const numbered = /^(\d+)-(\d+|B|BC|S)-(\d+)([A-Z]?)(?![\dA-Z])/.exec(rest);
  if (numbered) {
    // "EP-0-8-05" -> "Aula 0.8.05"; "DO-6-1-22 EXP GRAF" -> "Aula de CAD I (DO-6.1.22)"
    const [, a, b, c, suffix] = numbered;
    const re = new RegExp(`(^|[^\\d.])${a}\\.${b}\\.${c}${suffix}(?![\\dA-Z])`);
    return (name) => re.test(name);
  }
  const plain = /^(\d+)([AB]?)$/.exec(rest);
  if (plain) {
    // "DO-10A" -> "Aula DO-10 A"; "AS-3" -> "Aula AS-3"
    const re = new RegExp(`^AULA ${code} ?- ?${plain[1]} ?${plain[2]}$`);
    return (name) => re.test(name);
  }
  if (/^([A-E]|[AB]\d)$/.test(rest)) return (name) => name === `AULA ${rest}` || name === `AULA DE INFORMATICA ${rest}`;
  if (/^[PS]\d$/.test(rest)) {
    const re = new RegExp(`INFORMATICA ${rest}$`);
    return (name) => re.test(name);
  }
  // Salas con nombre propio: "Sala de Grados", "Aula Magna"... a veces con una coletilla ("Salón de Actos 1.2.3").
  const re = new RegExp(`^${escapeRe(rest)}($|[ .(-])`);
  return (name) => re.test(name);
}

export function matchRoom(key: string, spaces: GisRawSpace[]): GisRawSpace | null {
  const m = /^([A-Z]{2})-(.+)$/.exec(key);
  const building = m ? GIS_BUILDINGS[m[1]!] : undefined;
  if (!m || !building) return null;
  const alias = NAME_ALIASES[key];
  const test = alias ? (name: string) => name === alias || name.startsWith(`${alias} `) : nameTest(m[1]!, m[2]!);
  const prefix = `02.01.${building}.`;
  let hits = spaces.filter((s) => {
    if (!s.code.startsWith(prefix)) return false;
    const name = norm(s.name);
    return !NOT_THE_ROOM.test(name) && test(name);
  });
  // Con varios candidatos se descartan los que el GIS tiene como zona de paso (19xx) o despacho (10xx).
  if (hits.length > 1) hits = hits.filter((s) => ![10, 19].includes(Math.floor(s.use / 100)));
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * Aula -> estancia para todas las claves. `overrides` (config/gis-rooms.json) manda sobre las reglas: un
 * código fija la estancia y `null` deja el aula sin plano.
 */
export function matchRooms(keys: string[], spaces: GisRawSpace[], overrides: Record<string, string | null> = {}): { matches: Map<string, GisRawSpace>; problems: string[] } {
  const byCode = new Map(spaces.map((s) => [s.code, s]));
  const matches = new Map<string, GisRawSpace>();
  const problems: string[] = [];
  for (const key of keys) {
    if (Object.hasOwn(overrides, key)) {
      const code = overrides[key];
      if (!code) continue;
      const space = byCode.get(code);
      if (space) matches.set(key, space);
      else problems.push(`config/gis-rooms.json: ${key} apunta a ${code}, que no está en el GIS`);
      continue;
    }
    const space = matchRoom(key, spaces);
    if (space) matches.set(key, space);
  }
  return { matches, problems };
}

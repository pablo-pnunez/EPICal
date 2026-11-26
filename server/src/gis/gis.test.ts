import { matchRoom, matchRooms } from "./match.js";
import { parseFloorButtons, parseRoomDetail, parseSpaces, parseWalls, type GisRawSpace } from "./parse.js";
import { boundsOf, buildFloorPlan, classifyUse, labelPoint } from "./plan.js";

/** `npm run test:gis`: lector, emparejamiento y planos del GIS con datos de muestra (sin red). */

let failed = 0;
function check(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FALLO"} ${name}${ok ? "" : `\n      obtenido: ${JSON.stringify(got)}\n      esperado: ${JSON.stringify(want)}`}`);
}

// ---------------- Lectura ----------------

const button = (f: string) => `<div class="bPlanta" style="background-color:gray;">${f}</div>`;
check("plantas de abajo arriba", parseFloorButtons(["CU", "BC", "P1", "P0", "S1"].map(button).join("")), ["S1", "P0", "P1", "BC", "CU"]);

const row = (a: string, b: string) => `<tr><td class="ColumnaNombres">${a}</td>\n<td class="ColumnaValores">${b}</td></tr>`;
check("ficha", parseRoomDetail(`<table>${row("Superficie", "116.66668082979153 m²")}${row("Uso (capacidad)", "Aula (96)")}</table>`), { surface: 116.7, capacity: 96 });
check("ficha sin capacidad", parseRoomDetail(`<table>${row("Superficie", "20.0 m²")}${row("Uso (capacidad)", "Laboratorio (0)")}</table>`), { surface: 20, capacity: null });

const square = (x: number, y: number, side: number): [number, number][] => [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]];
const feature = (etiq: string, nombre: string, iduso: number) => ({ type: "Feature", geometry: { type: "MultiPolygon", coordinates: [[square(0, 0, 10)]] }, properties: { etiq, codest: 1, nombre, iduso } });
check("estancias: descarta las que no tienen código", parseSpaces({ features: [feature("02.01.08.00.P0.00.01", "Aula B1", 1101), feature("", "x", 0)] }).length, 1);
check("líneas redondeadas y sin puntos repetidos", parseWalls({ features: [{ geometry: { type: "MultiLineString", coordinates: [[[0, 0], [0.01, 0.01], [1.26, 0]]] } }] }), [[[0, 0], [1.3, 0]]]);

// ---------------- Emparejamiento ----------------

let nextId = 0;
const space = (code: string, name: string, use = 1101): GisRawSpace => ({ code, name, use, id: String(++nextId), polygons: [[square(nextId * 12, 0, 10)]] });
const spaces = [
  space("02.01.01.00.P1.00.11", "Aula A"),
  space("02.01.01.00.P1.00.10", "Aula B"),
  space("02.01.01.00.P0.00.01", "Aula de Informática B1", 1103),
  space("02.01.01.00.P0.00.02", "Sala Informática P4", 1103),
  space("02.01.01.00.P1.00.01", "Sala de Grados", 1902),
  space("02.01.01.00.P1.00.01.01", "Sala de Grados", 1504),
  space("02.01.02.00.P1.00.01", "Aula AS-1"),
  space("02.01.02.00.P1.00.10", "Aula AS-10"),
  space("02.01.04.00.P1.00.01", "Aula DE-1"),
  space("02.01.04.00.P1.00.99", "Almacén de Aula 1", 1105),
  space("02.01.05.00.P1.00.02", "Aula DO -17"),
  space("02.01.05.00.P1.00.04", "Aula DO-10 A"),
  space("02.01.05.06.P1.00.07", "Aula de CAD I (DO-6.1.22)"),
  space("02.01.08.00.P0.00.02", "Aula B1"),
  space("02.01.08.08.P0.00.02", "Aula 0.8.04"),
  space("02.01.08.08.P0.00.05", "Aula de informática 0.8.07B", 1103),
  space("02.01.08.02.P0.00.01", "Aula de Exámenes 2 (M-2)"),
  space("02.01.08.03.P0.00.03", "Aula de Exámenes 1 - 0.3.04"),
  space("02.01.08.05.P1.00.01", "Laboratorio Prácticas - 1.5.03. Electrónica de Potencia", 1202),
  space("02.01.08.05.P1.00.02", "Laboratorio Prácticas - 1.5.03  Electrónica Analógica", 1202),
  space("02.01.08.05.P1.00.03", "Despacho Tecnología Electrónica 1.5.03", 1004),
];
const code = (key: string) => matchRoom(key, spaces)?.code ?? null;
check("AN-A no es AN-B", code("AN-A"), "02.01.01.00.P1.00.11");
check("laboratorio AN-B1 (no el aula B1 del Polivalente)", code("AN-B1"), "02.01.01.00.P0.00.01");
check("AN-P4", code("AN-P4"), "02.01.01.00.P0.00.02");
check("repetida: gana la que no es zona de paso", code("AN-SALA DE GRADOS"), "02.01.01.00.P1.00.01.01");
check("AS-1 no es AS-10", code("AS-1"), "02.01.02.00.P1.00.01");
check("DE-1 ignora su almacén", code("DE-1"), "02.01.04.00.P1.00.01");
check("DO-17 con espacio raro", code("DO-17"), "02.01.05.00.P1.00.02");
check("DO-10A", code("DO-10A"), "02.01.05.00.P1.00.04");
check("aula con coletilla de Nexus", code("DO-6-1-22 EXP GRAF"), "02.01.05.06.P1.00.07");
check("EP-B1", code("EP-B1"), "02.01.08.00.P0.00.02");
check("numerada", code("EP-0-8-04"), "02.01.08.08.P0.00.02");
check("con letra", code("EP-0-8-07B"), "02.01.08.08.P0.00.05");
check("sin la letra no empareja", code("EP-0-8-07A"), null);
check("alias de exámenes", code("EP-AULA DE EXAMENES"), "02.01.08.03.P0.00.03");
check("alias de exámenes 2", code("EP-AULA EXAM2"), "02.01.08.02.P0.00.01");
check("ambigua: ninguna", code("EP-1-5-03"), null);
check("edificio desconocido", code("MEDIALAB"), null);
const manual = matchRooms(["EP-1-5-03", "AN-A", "AS-1"], spaces, { "EP-1-5-03": "02.01.08.05.P1.00.01", "AN-A": null, "AS-1": "02.01.99" });
check("correcciones manuales", [...manual.matches].map(([k, s]) => [k, s.code]), [["EP-1-5-03", "02.01.08.05.P1.00.01"]]);
check("avisa de un código manual que no existe", manual.problems.length, 1);

// ---------------- Planos ----------------

check("el nombre del GIS no se publica", classifyUse(1004), { kind: "otro" });
const shape: [number, number][] = [[0, 0], [30, 0], [30, 5], [5, 5], [5, 30], [0, 30]];
const point = labelPoint([[shape]]);
check("rótulo dentro de una planta en L", point.radius > 2 && (point.at[0] < 5 || point.at[1] < 5), true);

const drawn = [space("02.01.08.00.P0.00.01", "Despacho de Fulano", 1004), space("02.01.08.00.P0.00.02", "Aula B1")];
const box = boundsOf(drawn)!;
const plan = buildFloorPlan("EP", "P0", box, drawn, [[[box[0] + 1, box[1] + 1], [box[0] + 2, box[1] + 1]], [[9000, 9000], [9001, 9000]]], new Map([[drawn[1]!.code, { key: "EP-B1", label: "B1" }]]));
check("el aula lleva clave y rótulo", plan.spaces.filter((s) => s.room).map((s) => [s.room, s.label, s.kind]), [["EP-B1", "B1", "aula"]]);
check("el despacho no se rotula", JSON.stringify(plan).includes("Fulano"), false);
check("paths relativos en decímetros, eje Y invertido", plan.spaces[0]!.path.startsWith("M20 "), true);
check("se descartan las líneas fuera del encuadre", plan.walls.split("M").length - 1, 1);

if (failed) {
  console.error(`\n${failed} comprobación(es) fallida(s)`);
  process.exit(1);
}
console.log("\nTodo correcto");

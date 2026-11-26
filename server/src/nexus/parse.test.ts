import fs from "node:fs";
import path from "node:path";
import { paths } from "../paths.js";
import { classify, parseParams, parseWeekReport } from "./parse.js";
import { buildRoom, matchNexusKey, roomKey, splitRoomLabel } from "./roomInfo.js";

/**
 * `npm run test:nexus`: comprueba el lector de Nexus contra dos páginas reales guardadas en
 * `DATA_DIR/nexus-fixtures/` (no van al repositorio: son datos de una intranet). Son el formulario de
 * parámetros (`params.html`) y el informe de AN-A y AN-B1 de la semana del 16/11/2026 (`week.html`).
 */

const dir = path.join(path.dirname(paths.state), "nexus-fixtures");
if (!fs.existsSync(path.join(dir, "week.html"))) {
  console.log(`Sin fixtures en ${dir}: prueba omitida.`);
  process.exit(0);
}
const read = (f: string) => new TextDecoder("latin1").decode(fs.readFileSync(path.join(dir, f)));

let failed = 0;
function check(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FALLO"} ${name}${ok ? "" : `\n      obtenido: ${JSON.stringify(got)}\n      esperado: ${JSON.stringify(want)}`}`);
}

const params = parseParams(read("params.html"));
check("112 aulas en el desplegable", params.rooms.length, 112);
check("campos ocultos", params.hidden, { numMaxAulas: "112", numMaxTit: "19" });
check("primera aula", params.rooms[0], { id: "5273", label: "AN-A (164)" });

const report = parseWeekReport(read("week.html"));
check("semana", report.monday, "2026-11-16");
check("rango horario", report.hours, [540, 1200]);
check("tablas", report.tables.map((t) => t.label), ["AN-A (164)", "AN-B1 (20 PC)"]);

const anA = report.tables[0]!.slots;
const of = (day: number) => anA.filter((s) => s.day === day).map((s) => [s.start / 60, s.end / 60, s.activity]);
check("AN-A lunes", of(0), [
  [11, 12, "1-Empresa (TE-A)"],
  [12, 13, "1-Algebra (TE-A)"],
  [13, 14, "1-Algebra (PA1)"],
  [14, 15, "1-Calculo (PA1)"],
  [15, 16, "1-Metodologia Programacion (TE-A)"],
  [16, 17, "1-Estr. Discretas y Analisis Algoritmos (TE-A)"],
]);
check("AN-A sábado no lectivo entero", anA.filter((s) => s.day === 5), [{ day: 5, start: 540, end: 1200, status: "no_lectivo", activity: null }]);
const b1 = report.tables[1]!.slots;
check("AN-B1 lunes: dos horas seguidas de la misma clase se fusionan", b1.filter((s) => s.day === 0)[0], { day: 0, start: 540, end: 660, status: "ocupado", activity: "1-Calculo (PL1)" });

// Visto en la semana del 07/12/2026 (puente) y en Navidad: Nexus pinta los festivos como «Festivo», no como «Dia no lectivo».
check("«Festivo» es día no lectivo", classify("Festivo"), { status: "no_lectivo", activity: null });
check("«Dia no lectivo» es día no lectivo", classify("Dia no lectivo"), { status: "no_lectivo", activity: null });
check("una reserva es ocupación", classify("Examenes EPIGijon"), { status: "ocupado", activity: "Examenes EPIGijon" });

check("clave con puntos del PDF", roomKey("EP-0.8.07A"), "EP-0-8-07A");
check("clave sin tildes ni espacios dobles", roomKey("AN-Aula de  exámenes"), "AN-AULA DE EXAMENES");
check("etiqueta con capacidad", splitRoomLabel("EP-B1  (96 y 2 discapac)"), { name: "EP-B1", capacityLabel: "96 y 2 discapac" });
check("etiqueta sin capacidad", splitRoomLabel("DO-6-1-22 Exp Graf"), { name: "DO-6-1-22 Exp Graf", capacityLabel: "" });
const lab = buildRoom("AN-S1", "16 PC Libre Acceso", { nexus: true, pdf: false });
check("laboratorio de libre acceso", [lab.type, lab.seats, lab.computerType, lab.freeAccess, lab.building?.code, lab.shortName], ["laboratorio", 16, "PC", true, "AN", "S1"]);
check("DE = Departamental Este", buildRoom("DE-4", "58", { nexus: true, pdf: false }).building, { code: "DE", name: "Departamental Este" });
check("DO = Departamental Oeste", buildRoom("DO-1", "111", { nexus: true, pdf: false }).building, { code: "DO", name: "Departamental Oeste" });
const teo = buildRoom("EP-A2", "163 y 2 discapac", { nexus: true, pdf: false });
check("teoría con plazas accesibles", [teo.type, teo.seats, teo.accessibleSeats, teo.unparsedNote], ["teoria", 163, 2, null]);
const keys = new Set(params.rooms.map((o) => roomKey(splitRoomLabel(o.label).name)));
check("PDF -> Nexus: igual", matchNexusKey("AS-1", keys), "AS-1");
check("PDF -> Nexus: coletilla", matchNexusKey("DO-6-1-22", keys), "DO-6-1-22 EXP GRAF");
check("PDF -> Nexus: alias", matchNexusKey("AN-GRADOS", keys), "AN-SALA DE GRADOS");
check("PDF -> Nexus: laboratorio de departamento", matchNexusKey("DO-6-1-23", keys), null);

console.log(failed ? `\n${failed} comprobación(es) fallida(s)` : "\nTodo correcto");
process.exit(failed ? 1 : 0);

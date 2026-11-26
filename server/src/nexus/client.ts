import { constants } from "node:crypto";
import { Agent, fetch } from "undici";
import { config } from "../config.js";
import { parseCourseOptions, parseParams, parseWeekReport, type NexusParams, type NexusWeekReport } from "./parse.js";

/**
 * Cliente HTTP de Nexus, la aplicación de la EPI que gestiona las reservas de aulas. No tiene login, pero
 * solo responde dentro de la red de la Universidad. Es un ASP clásico con estado en la sesión: el curso
 * elegido en un paso condiciona el siguiente, así que cada consulta recorre el flujo entero con su cookie.
 *
 * Es lento y frágil: un informe tarda unos 4 s por aula y pedir «todas las aulas» de una semana no responde
 * ni en 3 minutos. Por eso siempre se pide en lotes pequeños y NUNCA en paralelo.
 */

const agent = new Agent({ connect: { secureOptions: constants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION } });
const USER_AGENT = "EPIcal/0.1 (+horarios EPI Gijón; revisión diaria)";
const PAGE_TIMEOUT_MS = 30_000;
const REPORT_TIMEOUT_MS = 180_000;

export class NexusError extends Error {}

function url(pathname: string): string {
  return `${config.nexusBaseUrl}/${pathname}`;
}

/** "2026-2027" -> "2026/2027", el formato del desplegable de Nexus. */
function courseValue(academicYear: string): string {
  return academicYear.replace("-", "/");
}

/** Curso académico vigente por fecha: agosto ya cuenta como el curso siguiente. */
export function currentAcademicYear(now = new Date()): string {
  const start = now.getUTCMonth() + 1 >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${start}-${start + 1}`;
}

export class NexusSession {
  private cookie = "";
  /** Aulas y campos ocultos del formulario de parámetros, leídos al abrir la sesión. */
  params!: NexusParams;

  private async request(pathname: string, opts: { form?: URLSearchParams; referer?: string; timeoutMs?: number } = {}): Promise<string> {
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "text/html" };
    if (this.cookie) headers.Cookie = this.cookie;
    if (opts.referer) headers.Referer = url(opts.referer);
    if (opts.form) headers["Content-Type"] = "application/x-www-form-urlencoded";
    let res;
    try {
      res = await fetch(url(pathname), {
        method: opts.form ? "POST" : "GET",
        body: opts.form?.toString(),
        headers,
        redirect: "follow",
        dispatcher: agent,
        signal: AbortSignal.timeout(opts.timeoutMs ?? PAGE_TIMEOUT_MS),
      });
    } catch (err) {
      const cause = (err as { cause?: Error }).cause;
      throw new NexusError(`No se pudo contactar con Nexus (${pathname}): ${cause?.message ?? (err as Error).message}. Solo responde dentro de la red de la Universidad.`);
    }
    if (!res.ok) throw new NexusError(`Nexus respondió HTTP ${res.status} en ${pathname}`);
    const fresh = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
    if (fresh.length) this.cookie = fresh.join("; ");
    // Nexus sirve ISO-8859-1 sin declararlo en la cabecera.
    return new TextDecoder("latin1").decode(await res.arrayBuffer());
  }

  /** Recorre el flujo hasta el formulario de parámetros del informe, con el curso académico ya elegido. */
  static async open(academicYear = currentAcademicYear()): Promise<NexusSession> {
    const s = new NexusSession();
    await s.request("consulta.asp");
    const courses = parseCourseOptions(await s.request("Comun/informeHorarios.asp?opt=sel", { referer: "consulta.asp" }));
    if (courses.length === 0) throw new NexusError("Nexus no ofrece ningún curso docente: puede haber cambiado de maquetado");
    // Si el curso calculado por fecha aún no existe (o ya no), se usa el último que ofrezca Nexus.
    const wanted = courseValue(academicYear);
    const course = courses.includes(wanted) ? wanted : courses[courses.length - 1]!;
    const html = await s.request("Comun/informeHorarios.asp?opt=selOpciones", {
      form: new URLSearchParams({ CursoDocente: course, enviar: "Seleccionar" }),
      referer: "Comun/informeHorarios.asp?opt=sel",
    });
    s.params = parseParams(html);
    return s;
  }

  /** Informe de la semana que contiene `date` ("dd/mm/aaaa") para unas pocas aulas (ids de ESTA sesión). */
  async fetchWeek(roomIds: string[], date: string): Promise<NexusWeekReport> {
    const form = new URLSearchParams({ periodo: "F", fechaIni: date, ...this.params.hidden });
    for (const id of roomIds) form.append("aulasSel", id);
    form.append("titulaciones", "TODAS");
    form.append("Submit", "Mostrar");
    const html = await this.request("Comun/iwhorarios.asp?opt=show", { form, referer: "Comun/informeHorarios.asp?opt=selOpciones", timeoutMs: REPORT_TIMEOUT_MS });
    return parseWeekReport(html);
  }
}

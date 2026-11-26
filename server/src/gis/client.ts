import { Agent, fetch } from "undici";
import { config } from "../config.js";
import { parseFloorButtons, parseRoomDetail, parseSpaces, parseWalls, type GisLine, type GisRawSpace, type GisRoomDetail } from "./parse.js";

/**
 * Cliente HTTP del GIS de la Universidad de Oviedo (https://gis.uniovi.es), solo con lo que ve alguien sin
 * identificarse. Dos orígenes:
 *
 *  - las páginas web (`/GISUniovi/*.do`, ISO-8859-1), que antes de responder pasan por el CAS en modo
 *    «gateway»: hay que seguir las redirecciones guardando las cookies de cada servidor;
 *  - el servidor de mapas que usa su visor (`/geoserver/wfs`, GeoJSON). No es una API documentada: puede
 *    cambiar sin aviso, y por eso lo ya descargado se conserva (ver pipeline/gis.ts).
 *
 * Los datos cambian muy de tarde en tarde; las peticiones van en serie y con pausas.
 */

const agent = new Agent();
const USER_AGENT = "EPIcal/0.1 (+horarios EPI Gijón; revisión diaria)";
const TIMEOUT_MS = 90_000;
const MAX_REDIRECTS = 8;
const PAUSE_MS = 400;
const MAX_BYTES = 40 * 1024 * 1024;

/** Capas del plano base (CAD) que se dibujan; el resto (sanitarios, mobiliario, sombreados…) no se pide. */
const WALL_LAYERS = ["distribucion", "puertas", "ventanas", "escalerasascensoreshuecos"];

export class GisError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Código GIS del edificio ("08") -> nombre de sus capas de mapa de una planta ("02010800p3"). 02.01 = campus de Gijón. */
function layerSuffix(building: string, floor: string): string {
  return `0201${building}00${floor.toLowerCase()}`;
}

export class GisClient {
  /** host -> nombre de cookie -> valor */
  private cookies = new Map<string, Map<string, string>>();

  private async request(address: string): Promise<ArrayBuffer> {
    await sleep(PAUSE_MS);
    const base = new URL(config.gisBaseUrl);
    let url = new URL(address, base);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // El CAS está en otro servidor de la Universidad; fuera de ella no se sigue ninguna redirección.
      if (url.host !== base.host && !(url.protocol === "https:" && url.hostname.endsWith(".uniovi.es"))) {
        throw new GisError(`El GIS redirige fuera de la Universidad (${url.host})`);
      }
      const jar = this.cookies.get(url.host);
      const headers: Record<string, string> = { "User-Agent": USER_AGENT };
      if (jar?.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      let res;
      try {
        res = await fetch(url, { headers, redirect: "manual", dispatcher: agent, signal });
      } catch (err) {
        const cause = (err as { cause?: Error }).cause;
        throw new GisError(`No se pudo contactar con el GIS (${url.pathname}): ${cause?.message ?? (err as Error).message}`);
      }
      for (const line of res.headers.getSetCookie()) {
        const pair = line.split(";")[0]!;
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const own = this.cookies.get(url.host) ?? new Map<string, string>();
        own.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
        this.cookies.set(url.host, own);
      }
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        url = new URL(location, url);
        continue;
      }
      if (!res.ok) throw new GisError(`El GIS respondió HTTP ${res.status} en ${url.pathname}`);
      const body = await res.arrayBuffer();
      if (body.byteLength > MAX_BYTES) throw new GisError(`Respuesta del GIS demasiado grande (${url.pathname})`);
      return body;
    }
    throw new GisError(`Demasiadas redirecciones en ${url.pathname}`);
  }

  private async page(address: string): Promise<string> {
    return new TextDecoder("latin1").decode(await this.request(address));
  }

  private async wfs(params: Record<string, string>): Promise<unknown> {
    const query = new URLSearchParams({ service: "WFS", version: "1.0.0", request: "GetFeature", outputFormat: "application/json", ...params });
    const text = new TextDecoder("utf-8").decode(await this.request(`/geoserver/wfs?${query}`));
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // Los errores llegan como XML con HTTP 200.
      const reason = /<ServiceException[^>]*>([\s\S]*?)<\/ServiceException>/.exec(text)?.[1]?.replace(/\s+/g, " ").trim();
      throw new GisError(`El servidor de mapas del GIS no devolvió GeoJSON: ${(reason ?? text).slice(0, 200)}`);
    }
  }

  /** Plantas que ofrece el visor para un edificio, de abajo arriba ("S1", "P0", …, "BC", "CU"). */
  async floors(building: string): Promise<string[]> {
    const floors = parseFloorButtons(await this.page(`/GISUniovi/GeoLoc.do?codEspacio=02.01.${building}.00.P0`));
    if (floors.length === 0) throw new GisError(`El GIS no lista plantas para el edificio ${building}: puede haber cambiado de maquetado`);
    return floors;
  }

  /** Estancias (polígonos) de una planta. */
  async spaces(building: string, floor: string): Promise<GisRawSpace[]> {
    return parseSpaces(await this.wfs({ typename: "estancias", viewparams: `capa:e_${layerSuffix(building, floor)}` }));
  }

  /** Líneas del plano base (tabiques, puertas, ventanas) de una planta. */
  async walls(building: string, floor: string): Promise<GisLine[]> {
    const filter = `strToLowerCase(layer) IN (${WALL_LAYERS.map((l) => `'${l}'`).join(",")})`;
    return parseWalls(await this.wfs({ typename: `uniovi:b_${layerSuffix(building, floor)}`, propertyName: "layer,the_geom", CQL_FILTER: filter }));
  }

  /** Ficha de una estancia: superficie y capacidad. `id` = `codest` del plano. */
  async detail(id: string): Promise<GisRoomDetail> {
    return parseRoomDetail(await this.page(`/GISUniovi/MostrarDetalle.do?tipoDetalle=dEstancia&idDetalle=${encodeURIComponent(id)}`));
  }
}

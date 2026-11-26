import { config } from "./config.js";
import { log } from "./log.js";
import { pruneExcelCache } from "./excel.js";
import { isGisDue, isGisRefreshRunning, refreshGis } from "./pipeline/gis.js";
import { isRefreshRunning, refresh } from "./pipeline/refresh.js";
import { isRoomsRefreshRunning, refreshRooms } from "./pipeline/rooms.js";
import { loadState } from "./pipeline/state.js";
import { paths } from "./paths.js";
import type { RoomCatalog } from "./types.js";
import { hoursSince, readJsonIfExists } from "./util.js";

const CHECK_EVERY_MS = 10 * 60_000;

/**
 * Planificador interno. En vez de un setInterval de N horas (que se desajusta si el servidor se
 * reinicia o la máquina se suspende) se comprueba cada 10 min si ya toca, mirando cuándo terminó
 * la última ejecución correcta (persistida en state.json). Así un reinicio no repite trabajo ni
 * deja pasar más tiempo del debido.
 */
export function startScheduler(): () => void {
  const tick = async () => {
    if (isRefreshRunning()) return;
    try {
      const state = await loadState();
      // Tras un intento fallido se espera al menos 1 h antes de reintentar (no machacar la web de la EPI).
      const due = hoursSince(state.lastSuccessAt) >= config.refreshHours && hoursSince(state.lastRun?.finishedAt) >= 1;
      if (due) {
        await refresh(state.lastSuccessAt ? "schedule" : "startup");
        await pruneExcelCache();
      }
    } catch (err) {
      log("scheduler", `Error en la actualización: ${(err as Error).message}`);
    }
    // Aulas: después de los horarios (su ocupación sale de ellos) y con su propio reloj, porque recorrer
    // Nexus puede tardar más de media hora. Si Nexus falló, se reintenta a las 2 h en vez de esperar un día.
    if (isRefreshRunning() || isRoomsRefreshRunning()) return;
    try {
      const rooms = await readJsonIfExists<RoomCatalog>(paths.rooms);
      const wait = rooms?.nexusError && config.nexusBaseUrl ? Math.min(2, config.refreshHours) : config.refreshHours;
      if (hoursSince(rooms?.generatedAt) >= wait) await refreshRooms();
    } catch (err) {
      log("scheduler", `Error en la actualización de aulas: ${(err as Error).message}`);
    }
    // GIS (planos y ubicación): necesita el catálogo de aulas y casi nunca tiene nada que descargar.
    if (isRoomsRefreshRunning() || isGisRefreshRunning()) return;
    try {
      if (await isGisDue()) await refreshGis();
    } catch (err) {
      log("scheduler", `Error en la actualización del GIS: ${(err as Error).message}`);
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), CHECK_EVERY_MS);
  return () => clearInterval(timer);
}

import { refreshRooms } from "./pipeline/rooms.js";

/**
 * `npm run refresh:rooms`: actualiza las aulas sin levantar el servidor web. Con `--all` ignora el presupuesto
 * de tiempo y pide a Nexus todas las semanas hasta el fin del cuatrimestre (primera carga; puede tardar horas).
 */
const stats = await refreshRooms({ all: process.argv.includes("--all") });
console.log(JSON.stringify(stats, null, 2));
process.exit(0);

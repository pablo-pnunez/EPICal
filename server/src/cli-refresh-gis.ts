import { refreshGis } from "./pipeline/gis.js";

/**
 * `npm run refresh:gis`: planos y ubicación de las aulas desde el GIS, sin levantar el servidor web. Con
 * `--force` vuelve a descargarlo todo aunque lo guardado sea reciente. Necesita el catálogo de aulas
 * (`npm run refresh:rooms`).
 */
const stats = await refreshGis({ force: process.argv.includes("--force") });
console.log(JSON.stringify(stats, null, 2));
process.exit(stats.error && stats.floors === 0 ? 1 : 0);

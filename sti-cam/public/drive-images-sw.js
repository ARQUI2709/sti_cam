/**
 * Caché de imágenes de Drive en el dispositivo (importado por el service worker).
 *
 * Los enlaces de miniatura de Drive están firmados: cambian y vencen en horas, así
 * que la caché normal del navegador casi nunca acierta. La página pide
 *   {scope}drive-img/{thumb|view}/{fileId}?u={enlace firmado}
 * y aquí se guarda por fileId, que es estable (la app nunca modifica una foto subida).
 *
 * Las respuestas de Google son opacas (sin CORS): no se puede saber si son un error.
 * Si la imagen no carga, la página borra esa entrada (ver DriveImages.js).
 */
const DRIVE_IMG_LIMITS = { thumb: 2500, view: 150 };
// La cola de fotos pendientes (IndexedDB) comparte la cuota del sitio: las imágenes
// solo pueden usar una parte. Chrome cuenta cada respuesta opaca como ~7 MB aunque
// pese 15 KB (en Android caben ~280) y no informa la cuota real, por eso hay además
// un tope fijo. Si aun así falta espacio, OfflineQueue borra estas imágenes.
const DRIVE_IMG_MAX_QUOTA = 0.3;
const DRIVE_IMG_MAX_BYTES = 2 * 1024 ** 3;
const DRIVE_IMG_COUNTED_BYTES = 15 * 1024 * 1024; // máximo por respuesta opaca
let driveImgWriting = 0;

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const match = url.pathname.match(/\/drive-img\/(thumb|view)\/([\w-]+)$/);
  if (!match) return;
  event.stopImmediatePropagation();
  event.respondWith(serveDriveImage(event, url, match[1]));
});

async function serveDriveImage(event, url, kind) {
  const key = url.origin + url.pathname;
  const cache = await caches.open(`drive-img-${kind}`).catch(() => null);
  const hit = await cache?.match(key).catch(() => null);
  if (hit) return hit;

  const source = url.searchParams.get('u');
  if (!source || !/^https:\/\/[\w-]+\.googleusercontent\.com\//.test(source)) return Response.error();

  const response = await fetch(source, { mode: 'no-cors', credentials: 'include' });
  if (cache && (response.ok || response.type === 'opaque')) {
    driveImgWriting++;
    try {
      if (await driveImagesFit()) {
        // Se espera a guardar para que, si la imagen resulta inválida, la página
        // siempre encuentre la entrada que debe borrar.
        await cache.put(key, response.clone());
        if (Math.random() < 0.03) event.waitUntil(trimDriveImages(cache, DRIVE_IMG_LIMITS[kind]));
      } else {
        event.waitUntil(makeRoomForDriveImages());
      }
    } catch (e) {
      // Se muestra igual, solo que sin guardar
      if (e?.name === 'QuotaExceededError') event.waitUntil(makeRoomForDriveImages());
    } finally {
      driveImgWriting--;
    }
  }
  return response;
}

async function driveImagesFit() {
  if (!navigator.storage?.estimate) return true;
  const { usage, quota } = await navigator.storage.estimate();
  const limit = Math.min(quota * DRIVE_IMG_MAX_QUOTA, DRIVE_IMG_MAX_BYTES);
  return usage + driveImgWriting * DRIVE_IMG_COUNTED_BYTES < limit;
}

let makingRoom = null;
function makeRoomForDriveImages() {
  makingRoom ??= (async () => {
    for (const kind of ['view', 'thumb']) {
      const cache = await caches.open(`drive-img-${kind}`);
      await trimDriveImages(cache, Math.floor((await cache.keys()).length / 2));
    }
  })().catch(() => {}).finally(() => { makingRoom = null; });
  return makingRoom;
}

/** Deja solo las `keep` imágenes guardadas más recientemente. */
async function trimDriveImages(cache, keep) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - keep)).map((k) => cache.delete(k)));
}

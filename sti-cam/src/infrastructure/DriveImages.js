/**
 * Infraestructura: imágenes de Drive (miniaturas y vista de pantalla completa).
 * La caché en el dispositivo vive en el service worker: public/drive-images-sw.js.
 */

// thumb: tamaño por defecto de Drive (~220px). view: nítida para el visor
// (~100–300 KB) en vez del original de varios MB.
const SIZES = { thumb: null, view: 1000 };

/** Enlace firmado de Google en el tamaño pedido, o null si no hay. */
export function signedImageUrl(photo, kind) {
  const link = photo.thumbnailLink;
  if (!link) return null;
  return SIZES[kind] ? link.replace(/=s\d+(-c)?$/, `=s${SIZES[kind]}`) : link;
}

const cachePath = (id, kind) => `${import.meta.env.BASE_URL}drive-img/${kind}/${encodeURIComponent(id)}`;

/** URL servida por la caché del service worker, o null si no está activo. */
export function cachedImageUrl(photo, kind) {
  if (!navigator.serviceWorker?.controller) return null;
  const signed = signedImageUrl(photo, kind);
  return cachePath(photo.id, kind) + (signed ? `?u=${encodeURIComponent(signed)}` : '');
}

/** Descarta una imagen guardada (p. ej. un error de Google que quedó en caché). */
export async function forgetImage(id, kinds = Object.keys(SIZES)) {
  try {
    await Promise.all(kinds.map(async (kind) => {
      const cache = await caches.open(`drive-img-${kind}`);
      await cache.delete(new URL(cachePath(id, kind), window.location.origin).href);
    }));
  } catch { /* sin Cache API: no hay nada que borrar */ }
}

export async function clearImages() {
  try {
    await Promise.all(Object.keys(SIZES).map((kind) => caches.delete(`drive-img-${kind}`)));
  } catch { /* idem */ }
}

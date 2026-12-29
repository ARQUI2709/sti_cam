/**
 * Infraestructura: copia local de la lista de fotos de cada proyecto, para mostrar
 * la galería al instante mientras se consulta Drive. Drive sigue siendo la fuente
 * de verdad. Base de datos aparte de OfflineQueue: aquí nada es irrecuperable.
 */

const DB_NAME = 'sti-cam-gallery';
const STORE = 'projects';
// Los enlaces firmados de Drive duran "del orden de horas": pasado este tiempo no se
// usan, y solo se ven las imágenes ya guardadas hasta que llegue la lista nueva.
const LINK_TTL_MS = 60 * 60 * 1000;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, action) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** @returns {Promise<Array|null>} null si no hay copia o no se puede leer */
export async function loadGallery(projectName) {
  try {
    const saved = await run('readonly', (s) => s.get(projectName));
    if (!saved) return null;
    if (Date.now() - saved.savedAt < LINK_TTL_MS) return saved.photos;
    return saved.photos.map((p) => ({ ...p, thumbnailLink: null, linkExpired: true }));
  } catch {
    return null;
  }
}

/** Guarda la lista tal como llegó de Drive (con enlaces recién firmados). */
export async function saveGallery(projectName, photos) {
  try {
    await run('readwrite', (s) => s.put({ savedAt: Date.now(), photos }, projectName));
  } catch { /* solo se pierde la carga instantánea */ }
}

/** Quita fotos borradas sin renovar la vigencia de los enlaces. */
export async function removeFromGallery(projectName, ids) {
  try {
    const saved = await run('readonly', (s) => s.get(projectName));
    if (!saved) return;
    const gone = new Set(ids);
    const photos = saved.photos.filter((p) => !gone.has(p.id));
    await run('readwrite', (s) => s.put({ ...saved, photos }, projectName));
  } catch { /* la próxima consulta a Drive lo corrige */ }
}

export async function clearGalleries() {
  try {
    await run('readwrite', (s) => s.clear());
  } catch { /* nada que borrar */ }
}

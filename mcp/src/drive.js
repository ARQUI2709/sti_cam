/**
 * Cliente de Google Drive de SOLO LECTURA (únicamente GET) para la estructura
 * de STI-Cam: Mi unidad / STI-Fotos / {proyecto} / fotos + hoja STI_000_{proyecto}.
 * No guarda listados en caché: una foto recién subida aparece en la siguiente consulta.
 */
import { LOGIN_HINT } from './auth.js';
import { UserError } from './errors.js';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const ROOT_FOLDER = 'STI-Fotos';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const PHOTO_FIELDS = 'id,name,mimeType,createdTime,size,webViewLink,properties,parents';
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 1000;
const PARENTS_PER_QUERY = 40; // Mantiene corta la URL cuando hay muchos proyectos.

export const EMPTY_HINT =
  'No se encontró la carpeta STI-Fotos o no tiene proyectos visibles. Verifica que iniciaste sesión con la misma cuenta de la app y que el cliente OAuth es del mismo proyecto de Google Cloud (ver README, "Solución de problemas").';

const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const inParents = (folders) => `(${folders.map((f) => `${quote(f.id)} in parents`).join(' or ')})`;
const newestFirst = (a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime);

export const normalize = (text) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function httpError(res) {
  const body = await res.json().catch(() => ({}));
  const reasons = [
    ...(body.error?.errors || []).map((e) => e.reason),
    ...(body.error?.details || []).map((d) => d.reason),
  ];
  if (res.status === 401) return new UserError(`Google rechazó la sesión. ${LOGIN_HINT}`);
  if (reasons.includes('accessNotConfigured') || reasons.includes('SERVICE_DISABLED')) {
    return new UserError('La API de Google Drive no está habilitada en el proyecto de Google Cloud. Habilítala e inténtalo de nuevo.');
  }
  if (res.status === 429 || reasons.some((r) => /RateLimitExceeded$/i.test(r || ''))) {
    return new UserError('Google Drive está limitando las consultas. Espera un minuto e inténtalo de nuevo.');
  }
  if (res.status === 403) return new UserError(`Google Drive negó el acceso (403). ${LOGIN_HINT}`);
  return new UserError(`Google Drive respondió con un error (HTTP ${res.status}). Inténtalo de nuevo.`);
}

export function createDrive({ getToken, fetchFn = fetch }) {
  /** GET autenticado. Devuelve null en 404. */
  async function get(path, params) {
    const url = `${DRIVE_API}/${path}?${new URLSearchParams(params)}`;
    let token = await getToken();
    try {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchFn(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 401 && attempt === 0) {
          token = await getToken({ rejected: token });
          continue;
        }
        if (res.status === 404) return null;
        if (!res.ok) throw await httpError(res);
        return await res.json();
      }
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError(
        e.name === 'TimeoutError'
          ? 'Google Drive tardó demasiado en responder. Inténtalo de nuevo.'
          : 'No se pudo conectar con Google Drive. Revisa la conexión a internet.',
        { cause: e },
      );
    }
  }

  /** Recorre archivos página por página; quien consume decide cuándo parar. */
  async function* iterate({ q, fields, orderBy, pageSize = PAGE_SIZE }) {
    let pageToken;
    do {
      const data = await get('files', {
        q,
        fields: `nextPageToken,files(${fields})`,
        orderBy,
        pageSize: String(pageSize),
        ...(pageToken && { pageToken }),
      });
      if (!data) return;
      yield* data.files || [];
      pageToken = data.nextPageToken;
    } while (pageToken);
  }

  async function collect(query, max = Infinity) {
    const out = [];
    for await (const file of iterate(query)) {
      out.push(file);
      if (out.length >= max) break;
    }
    return out;
  }

  async function listProjects() {
    const roots = await collect({
      q: `name=${quote(ROOT_FOLDER)} and mimeType='${FOLDER_MIME}' and 'root' in parents and trashed=false`,
      fields: 'id',
      orderBy: 'createdTime',
    });
    if (!roots.length) return [];
    return collect({
      q: `mimeType='${FOLDER_MIME}' and ${inParents(roots)} and trashed=false`,
      fields: 'id,name,webViewLink',
      orderBy: 'name',
    });
  }

  /**
   * Busca un proyecto por nombre. Devuelve una lista de carpetas porque Drive
   * permite duplicados con el mismo nombre: para el usuario son un solo proyecto.
   */
  async function findProject(name) {
    const projects = await listProjects();
    if (!projects.length) throw new UserError(EMPTY_HINT);
    const wanted = normalize(name);
    if (!wanted) throw new UserError('Indica el nombre del proyecto.');

    const same = projects.filter((p) => p.name === name);
    if (same.length) return same;
    const exact = projects.filter((p) => normalize(p.name) === wanted);
    const matches = exact.length ? exact : projects.filter((p) => normalize(p.name).includes(wanted));
    const names = [...new Set(matches.map((p) => p.name))];
    if (names.length === 1) return matches;

    const list = (items) => items.map((n) => JSON.stringify(n)).join(', ');
    throw new UserError(names.length
      ? `Hay varios proyectos que coinciden con ${JSON.stringify(name)}: ${list(names)}. Indica cuál.`
      : `No existe un proyecto que coincida con ${JSON.stringify(name)}. Proyectos disponibles: ${list([...new Set(projects.map((p) => p.name))])}.`);
  }

  /** Fotos de las carpetas dadas, de la más reciente a la más antigua por fecha de captura. */
  async function listPhotos(folders, { from, before, name, filter, max }) {
    const conditions = [
      "mimeType contains 'image/'",
      'trashed=false',
      ...(from ? [`createdTime >= '${from}'`] : []),
      ...(before ? [`createdTime < '${before}'`] : []),
      ...(name ? [`name=${quote(name)}`] : []),
    ];
    const found = [];
    for (const group of chunk(folders, PARENTS_PER_QUERY)) {
      let count = 0;
      for await (const file of iterate({
        q: [inParents(group), ...conditions].join(' and '),
        fields: PHOTO_FIELDS,
        orderBy: 'createdTime desc',
        pageSize: filter ? PAGE_SIZE : Math.min(max, PAGE_SIZE),
      })) {
        if (filter && !filter(file)) continue;
        found.push(file);
        if (++count >= max) break;
      }
    }
    return found.sort(newestFirst).slice(0, max);
  }

  /** Metadatos de un archivo por ID, o null si no existe o no es visible. */
  const getPhoto = (id) =>
    get(`files/${encodeURIComponent(id)}`, { fields: `${PHOTO_FIELDS},trashed` });

  async function findSheet(folder) {
    const [sheet] = await collect({
      q: `name=${quote(`STI_000_${folder.name}`)} and mimeType='${SHEET_MIME}' and ${inParents([folder])} and trashed=false`,
      fields: 'id,name,webViewLink',
      orderBy: 'createdTime',
    }, 1);
    return sheet || null;
  }

  return { listProjects, findProject, listPhotos, getPhoto, findSheet };
}

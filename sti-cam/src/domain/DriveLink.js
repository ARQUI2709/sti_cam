/**
 * Enlace de Google Drive para ver un archivo.
 * Usa el webViewLink de la API si existe; si no, lo deriva del ID, así una foto
 * recién subida tiene enlace sin otra llamada a la API.
 * @param {string} [fileId]
 * @param {string} [webViewLink]
 * @returns {string|null} null si no hay archivo en Drive (p. ej. modo demo)
 */
export function driveLink(fileId, webViewLink) {
  if (webViewLink) return webViewLink;
  return fileId ? `https://drive.google.com/file/d/${fileId}/view` : null;
}

# STI-Cam para Claude (servidor MCP)

Permite pedirle a Claude, en tu computador, los enlaces de Google Drive de las fotos subidas con STI-Cam:

> Dame el link de las últimas fotos del proyecto Torre Norte

Cada pregunta consulta Drive en ese momento, así que una foto aparece apenas termina de subir. Es de **solo lectura**: no puede subir, borrar, mover ni compartir nada.

## Instalación en Windows

Necesitas [Node.js](https://nodejs.org) 20 o superior, [pnpm](https://pnpm.io) y Claude Desktop.

### 1. Crear el cliente de Google (una sola vez)

En [Google Cloud Console](https://console.cloud.google.com), abre **el mismo proyecto que usa la app STI-Cam**. Con el permiso `drive.file`, Google solo muestra los archivos creados por ese mismo proyecto; con otro, la lista saldría vacía.

1. Verifica que **Google Drive API** esté habilitada.
2. Ve a **Google Auth Platform > Clientes > Crear cliente** (o **APIs y servicios > Credenciales**).
3. Elige el tipo **App de escritorio** y créalo. No modifiques el cliente web de la app.
4. Descarga el JSON y guárdalo con el nombre `client.json` en `%APPDATA%\sti-cam-mcp\` (crea la carpeta si no existe).

**Sobre la duración de la sesión:** si la pantalla de consentimiento está en modo **"Prueba"** (Testing), la sesión vence a los **7 días** y hay que repetir `pnpm run login`. Para evitarlo, publica la app en **"En producción"** (Google Auth Platform > Público). En modo Prueba, tu cuenta también debe estar en la lista de usuarios de prueba.

### 2. Instalar y conectar

En una terminal, dentro de esta carpeta:

```bat
cd C:\ruta\sti_cam\mcp
pnpm install
pnpm run login
```

Escribe `pnpm run login`, con `run`: `pnpm login` es otra cosa (inicia sesión en el registro de paquetes).

Se abre el navegador: entra con **la misma cuenta de Google con la que subes las fotos** y acepta el permiso de Drive. Si PowerShell bloquea `pnpm`, usa el Símbolo del sistema (cmd).

### 3. Agregarlo a Claude Desktop

Abre **Configuración > Desarrollador > Editar configuración**. En `claude_desktop_config.json`, agrega `sti-cam` dentro de `mcpServers`, sin borrar los servidores que ya tengas:

```json
{
  "mcpServers": {
    "sti-cam": {
      "command": "node",
      "args": ["C:\\ruta\\sti_cam\\mcp\\src\\index.js"]
    }
  }
}
```

Usa la ruta real, con doble barra `\\`. Después **cierra Claude Desktop por completo** (clic derecho en el ícono junto al reloj > Salir) y ábrelo de nuevo.

### Claude Code (opcional)

```bat
claude mcp add --scope user sti-cam -- node "C:\ruta\sti_cam\mcp\src\index.js"
```

### macOS y Linux

Los pasos son los mismos. `client.json` va en `~/.config/sti-cam-mcp/`, y la ruta en la configuración es del tipo `/ruta/sti_cam/mcp/src/index.js`.

## Preguntas de ejemplo

- ¿Qué proyectos tengo en STI-Cam?
- Dame el link de la última foto.
- Dame los links de las fotos de Torre Norte del 10 al 12 de marzo.
- Dame el link de la foto `STI_Torre_2026-03-10`.
- Pásame la hoja de cálculo de Torre Norte.

"Última" significa la de **captura** más reciente, no la última en subir. Una foto importada de la galería conserva su fecha original: búscala por esa fecha o por su nombre. Las fechas se interpretan en hora de Bogotá.

## Solución de problemas

| Problema | Qué hacer |
|---|---|
| Claude no muestra STI-Cam | Revisa la ruta y el JSON, y reinicia Claude Desktop por completo. Si dice que no encuentra `node`, usa su ruta completa en `command`, por ejemplo `"C:\\Program Files\\nodejs\\node.exe"`. |
| No responde desde el celular o la web | El servidor vive en tu computador: debe estar encendido, y la consulta se hace desde Claude en ese equipo. |
| "La sesión venció" o "todavía no está conectado" | Ejecuta `pnpm run login`. No hace falta reiniciar Claude. |
| La foto no aparece | Confirma en la app que terminó de subir y revisa su fecha de captura. |
| No aparece ningún proyecto | Casi siempre es otra cuenta de Google o un cliente de otro proyecto de Google Cloud. Corrígelo y repite `pnpm run login`. |

Si la cuenta y el proyecto son correctos y la lista sigue vacía, puedes usar el permiso `drive.readonly`. Es más amplio: da lectura de **todo** tu Drive, aunque estas herramientas solo consultan STI-Fotos. Agrega ese permiso en Google Auth Platform > Acceso a los datos y, en cmd, ejecuta:

```bat
set "STI_CAM_SCOPE=drive.readonly"
pnpm run login
```

Para volver al permiso normal, abre otra terminal y repite `pnpm run login`.

## Privacidad

- **Cualquiera que tenga un enlace puede abrirlo**, sin iniciar sesión: la app publica las carpetas como "cualquier persona con el enlace". Compártelos con ese criterio.
- La sesión se guarda en `token.json`, junto a `client.json`, fuera del repositorio. No compartas ninguno de los dos.
- Los nombres, fechas, ubicaciones y enlaces que consultes llegan a Claude como parte de la conversación.
- Para revocar el acceso, elimina STI-Cam en [las conexiones de tu cuenta de Google](https://myaccount.google.com/connections) y borra `token.json`. Esto también puede cerrar la sesión de la app.

## Variables opcionales

| Variable | Uso |
|---|---|
| `STI_CAM_CONFIG_DIR` | Carpeta de configuración distinta |
| `STI_CAM_CLIENT_FILE` | Ruta distinta para `client.json` |
| `STI_CAM_SCOPE` | `drive.file` (predeterminado) o `drive.readonly` |

Las dos primeras deben tener el mismo valor al ejecutar `pnpm run login` y en el bloque `"env"` de la configuración de Claude.

Pruebas: `pnpm test`.

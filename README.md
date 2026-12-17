# Plugins de RMR para Claude Code

## n8n-cumplimiento

Automatiza procesos en n8n a partir de un enunciado. Por cada workflow escribe un contrato, lo construye en tu instancia, prueba cada criterio de aceptación y lo evalúa con el estándar de cumplimiento (gates + puntaje). Los workflows quedan siempre inactivos: activarlos es una decisión tuya.

Incluye:

| Pieza | Para qué |
|---|---|
| `/n8n-cumplimiento:n8n-build <enunciado o archivo .md>` | Automatiza un proceso. Para iterar, pasale una carpeta `specs/...`. |
| `/n8n-cumplimiento:n8n-revision <workflow> [7\|30]` | Revisa cómo viene funcionando un workflow activo a los 7 o 30 días. |
| Subagente `n8n-cumplimiento:n8n-architect` | Hace el trabajo de `/n8n-build`. No puede publicar, despublicar, archivar ni restaurar workflows. |
| `compliance/` | El estándar y el script `evaluar.mjs` que calcula el veredicto. |

### Requisitos

- Claude Code y Node.js en la máquina.
- Acceso MCP a la instancia de n8n: la URL del servidor MCP y un token de acceso, los dos desde la configuración de MCP de n8n.

### Instalación

1. Agregá el marketplace (una vez). Desde un repositorio de GitHub:

   ```
   claude plugin marketplace add mthibes/n8n-agent-plugin
   ```

   O desde una carpeta local:

   ```
   claude plugin marketplace add "<ruta>/n8n-plugins"
   ```

2. Instalá el plugin:

   ```
   claude plugin install n8n-cumplimiento@rmr
   ```

3. Al activarlo, Claude Code pide la URL del MCP de n8n y el token. El token se guarda en el almacén de credenciales de Claude Code, no en archivos.

### Dónde quedan los resultados

Cada enunciado crea una carpeta `specs/AAAA-MM-DD-<tema>/` en el proyecto donde estés trabajando, con el contrato, el workflow exportado, la evidencia de las pruebas y el reporte de cada workflow. Cada reporte también se registra en la Data Table `cumplimiento-workflows` de la instancia n8n (se crea sola si no existe).

### Seguridad

- Un hook del plugin rechaza cualquier llamada del subagente `n8n-architect` a `publish_workflow`, `unpublish_workflow`, `archive_workflow` o `restore_workflow_version`, venga del conector que venga (el del plugin o uno de claude.ai). Fuera del subagente, esas herramientas siguen sujetas a los permisos normales de la sesión.
- El subagente usa la conexión a n8n que haya en la sesión. Si tenés el conector n8n de claude.ai apuntando a la misma instancia, Claude Code deja uno solo de los dos; cualquiera sirve.
- Si no hay ninguna conexión a n8n, el subagente avisa y no construye nada.

### Desarrollo

```
claude plugin validate ./plugins/n8n-cumplimiento
claude --plugin-dir ./plugins/n8n-cumplimiento
node --test ./plugins/n8n-cumplimiento/compliance/evaluar.test.mjs
```

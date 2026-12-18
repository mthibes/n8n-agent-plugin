# Plugins de RMR para Claude Code

## n8n-agent

Automatiza procesos en n8n a partir de un enunciado. Por cada workflow escribe un contrato, lo construye en tu instancia, prueba cada criterio de aceptación y lo evalúa con el estándar de cumplimiento (gates + puntaje). Los workflows quedan siempre inactivos: activarlos es una decisión tuya.

Todo empieza por el planner: te hace las preguntas necesarias, escribe un plan y no construye nada hasta que lo apruebes.

Incluye:

| Pieza | Qué es | Para qué |
|---|---|---|
| Agente `n8n-agent:planner` | Agente de la sesión | Conversa con vos y sigue `/n8n-plan`. Solo lee en n8n y el único subagente que lanza es el architect. Ver "Sesión de planner". |
| `/n8n-agent:n8n-plan [idea, archivo .md, carpeta specs/... o "revisar <workflow>"]` | Skill del planner, también usable como comando | Te entrevista, escribe `plan.md`, espera tu aprobación, lanza al architect y verifica sus reportes. También reintenta una construcción o pide la revisión a 7 y 30 días. |
| Subagente `n8n-agent:architect` | Builder | Construye, prueba y evalúa. Arranca con `n8n-build` y `n8n-compliance` cargados. No puede publicar, despublicar, archivar ni restaurar workflows. |
| `n8n-build` | Skill del architect, no es un comando | Su manual de desarrollo: contrato, construcción, pruebas por criterio e iteración. |
| `n8n-compliance` | Skill del architect, no es un comando | El estándar, el script `evaluar.mjs` que calcula el veredicto, y la revisión de producción a 7 y 30 días. |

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
   claude plugin install n8n-agent@rmr
   ```

3. Al activarlo, Claude Code pide la URL del MCP de n8n y el token. El token se guarda en el almacén de credenciales de Claude Code, no en archivos.

### Sesión de planner

Para que una carpeta de trabajo arranque siempre con el planner como agente, agregá en su `.claude/settings.json`:

```json
{ "agent": "n8n-agent:planner" }
```

O arrancalo a mano con `claude --agent n8n-agent:planner`. En esa sesión contás lo que querés automatizar y el planner te entrevista, escribe el plan, espera tu aprobación y lanza al architect. Ahí mismo pedís reintentar una construcción o revisar cómo viene un workflow activo. Para cualquier otra tarea, abrí una sesión normal.

En una sesión normal, `/n8n-agent:n8n-plan` hace el mismo recorrido, pero sin los límites del hook para la conversación principal.

### Dónde quedan los resultados

Cada enunciado crea una carpeta `specs/AAAA-MM-DD-<tema>/` en el proyecto donde estés trabajando, con el contrato, el workflow exportado, la evidencia de las pruebas y el reporte de cada workflow. Cada reporte también se registra en la Data Table `cumplimiento-workflows` de la instancia n8n (se crea sola si no existe).

### Seguridad

- Un hook del plugin (`hooks/limites-por-agente.mjs`) aplica estos límites, venga la herramienta del conector n8n que venga (el del plugin o uno de claude.ai):
  - El subagente `architect` no puede usar `publish_workflow`, `unpublish_workflow`, `archive_workflow` ni `restore_workflow_version`.
  - El agente `planner` no puede usar ninguna herramienta de n8n que cree, modifique, ejecute, publique o borre, y el único subagente que puede lanzar es `architect`.
  - En cualquier otra sesión, esas herramientas siguen sujetas a los permisos normales.
- El subagente usa la conexión a n8n que haya en la sesión. Si tenés el conector n8n de claude.ai apuntando a la misma instancia, Claude Code deja uno solo de los dos; cualquiera sirve.
- Si no hay ninguna conexión a n8n, el subagente avisa y no construye nada.

### Desarrollo

```
claude plugin validate ./plugins/n8n-agent
claude --plugin-dir ./plugins/n8n-agent
node --test ./plugins/n8n-agent/skills/n8n-compliance/scripts/evaluar.test.mjs ./plugins/n8n-agent/hooks/limites-por-agente.test.mjs
```

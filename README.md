# Plugins de RMR para Claude Code

## n8n-agent

Automatiza procesos en n8n a partir de un enunciado. Por cada workflow escribe un contrato, lo construye en tu instancia, prueba cada criterio de aceptación y lo evalúa con el estándar de cumplimiento (gates + puntaje). Los workflows quedan siempre inactivos: activarlos es una decisión tuya.

Si el proceso todavía no está bien definido, empezá por `/n8n-plan`: te hace las preguntas necesarias, escribe un plan y no construye nada hasta que lo apruebes.

Incluye:

| Pieza | Para qué |
|---|---|
| `/n8n-agent:n8n-plan [idea o archivo .md]` | Te entrevista hasta entender el proceso, escribe `plan.md`, espera que lo apruebes o lo cambies y después lanza `/n8n-build`. Para retomar un plan, pasale su carpeta `specs/...`. |
| `/n8n-agent:n8n-build <enunciado o archivo .md>` | Automatiza un proceso. Para iterar, pasale una carpeta `specs/...`. |
| `/n8n-agent:n8n-revision <workflow> [7\|30]` | Revisa cómo viene funcionando un workflow activo a los 7 o 30 días. |
| Agente `n8n-agent:planner` | Agente para la sesión entera: conversa con vos, planifica con `/n8n-plan` y lanza al architect. Solo lee en n8n. Ver "Sesión de planner". |
| Subagente `n8n-agent:architect` | Hace el trabajo de `/n8n-build`. No puede publicar, despublicar, archivar ni restaurar workflows. |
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
   claude plugin install n8n-agent@rmr
   ```

3. Al activarlo, Claude Code pide la URL del MCP de n8n y el token. El token se guarda en el almacén de credenciales de Claude Code, no en archivos.

### Sesión de planner

Para que una carpeta de trabajo arranque siempre con el planner como agente, agregá en su `.claude/settings.json`:

```json
{ "agent": "n8n-agent:planner" }
```

O arrancalo a mano con `claude --agent n8n-agent:planner`. En esa sesión contás lo que querés automatizar y el planner te entrevista, escribe el plan, espera tu aprobación y lanza al architect. Para cualquier otra tarea, abrí una sesión normal.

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
node --test ./plugins/n8n-agent/compliance/evaluar.test.mjs ./plugins/n8n-agent/hooks/limites-por-agente.test.mjs
```

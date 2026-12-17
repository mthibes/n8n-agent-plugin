---
name: n8n-revision
description: Revisión de cumplimiento post-despliegue de un workflow n8n (sección 5 del estándar), a los 7 y 30 días de activarlo. Úsalo con /n8n-revision <ID o nombre del workflow> [7|30], o cuando el usuario pida revisar cómo viene funcionando un workflow construido con /n8n-build.
---

# /n8n-revision

Aplica la sección 5 de `${CLAUDE_PLUGIN_ROOT}/compliance/estandar-cumplimiento.md` a un workflow activo. Solo lees y reportas: no cambias nada en n8n. Usa las herramientas del MCP de n8n de la sesión: las del plugin (`mcp__plugin_n8n-cumplimiento_n8n__*`) o las de un conector n8n de claude.ai.

## Pasos

1. **Ubicar el workflow y su contrato.**
   - Resuelve el ID con `search_workflows` y lee el workflow con `get_workflow_details`.
   - Busca su `<nombre>.contract.json` en `specs/*/`.
   - Si no tiene contrato, dilo: la revisión se hace igual, pero sin poder verificar el resultado de negocio contra `side_effects`.
   - Si el workflow está inactivo, avisa que no hay ejecuciones de producción que revisar y termina.

2. **Ventana.** Usa los días del argumento (7 por defecto). `startedAfter` = ahora − N días.

3. **Tasa de éxito.**
   - Llama a `search_workflow_executions` con `workflowId` y `startedAfter`, y pagina con `nextCursor` hasta traer todas.
   - Tasa = `success` / (`success` + `error` + `crashed`). No cuentes `running`, `waiting` ni `canceled`.
   - Objetivo: ≥ 98 %. Con menos de 5 ejecuciones, informa la tasa pero marca el resultado como "muestra insuficiente".

4. **Errores por tipo y tendencia.**
   - Para cada ejecución fallida (hasta 20, las más recientes), `get_workflow_execution` da el nodo y el mensaje de error.
   - Agrupa por nodo y mensaje.
   - Tendencia: compara la primera mitad de la ventana con la segunda.

5. **Resultado de negocio.**
   - Toma hasta 3 ejecuciones exitosas recientes.
   - Para cada `side_effect` del contrato, confirma con `get_workflow_execution` que el nodo que lo produce tuvo salida real (no vacía).
   - Si hay una herramienta conectada que lo permite (por ejemplo leer la Data Table o la planilla destino), verifica el efecto en el sistema destino.
   - Di qué verificaste y cómo.

6. **Registrar.**
   - Escribe `specs/<carpeta del contrato>/<nombre>.revision-<N>d-<AAAA-MM-DD>.md` con la tasa, los errores agrupados, la tendencia y la verificación de negocio.
   - Agrega una fila a la Data Table `cumplimiento-workflows`:
     - `version` = `versionId` actual.
     - `verdict` = `REVISION_<N>D_OK` o `REVISION_<N>D_BAJO_UMBRAL`.
     - `score` = tasa de éxito × 100, redondeada.
     - `failures_json` = errores agrupados.
     - `date` = ahora.

7. **Si baja del umbral** (tasa < 98 % o un efecto de negocio sin verificar), di que **se reabre el contrato**:
   - Propón los criterios de aceptación nuevos o corregidos que cubrirían los errores encontrados.
   - Ofrece correr `/n8n-cumplimiento:n8n-build specs/<carpeta>` para iterar.
   - No edites el contrato sin el visto bueno del usuario.

## Programarla

Si el usuario pide que la revisión se haga sola, usa las herramientas de tareas programadas (`create_scheduled_task`) para correr `/n8n-cumplimiento:n8n-revision <ID> 7` y `/n8n-cumplimiento:n8n-revision <ID> 30` a los 7 y 30 días de la fecha de activación que él indique.

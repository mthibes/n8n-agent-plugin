---
name: n8n-compliance
description: Estándar de cumplimiento de workflows n8n y su evaluación determinista con evaluar.mjs. Dos modos, evaluar un build antes de activarlo y revisar un workflow activo a los 7 o 30 días. Lo usa el subagente architect; no es un comando.
user-invocable: false
---

# n8n-compliance

El estándar de cumplimiento y la herramienta que lo aplica, en una sola pieza:

| Archivo | Qué es |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}/skills/n8n-compliance/estandar-cumplimiento.md` | Contrato, rúbrica, umbrales, prompt del juez, formato del reporte y revisión post-despliegue. El anexo dice cómo se aplica con este plugin. |
| `${CLAUDE_PLUGIN_ROOT}/skills/n8n-compliance/scripts/evaluar.mjs` | Valida contratos y calcula gates, puntaje y veredicto. |

Abreviatura en este skill: `EVALUAR` = `node "${CLAUDE_PLUGIN_ROOT}/skills/n8n-compliance/scripts/evaluar.mjs"`.

## Reglas

- **Lee `estandar-cumplimiento.md` completo** antes de evaluar o revisar por primera vez en la tarea.
- **El puntaje y el veredicto los calcula `EVALUAR`. Tú no.** Nunca escribas un puntaje, un gate o un veredicto que no haya salido del script.
- **Nunca marques un criterio como aprobado sin evidencia**: un `execution_id` de `test_workflow` o el resultado textual de una herramienta.
- **No digas "terminado" si el veredicto es NO_CUMPLE.**
- Cada evaluación y cada revisión se registra como fila en la Data Table `cumplimiento-workflows`. Si la tabla no existe, créala en el proyecto del workflow con estas columnas: `workflow` string, `version` string, `verdict` string, `score` number, `failures_json` string, `date` date.

## Validar un contrato

`EVALUAR contrato <ruta>.contract.json`. Corrige el contrato hasta que salga con código 0. La salida en YAML es la que va en `spec.md`.

## Modo build: evaluar antes de activar

Se usa al terminar de construir y probar cada workflow, y en cada ciclo de corrección (N = 1, 2, 3).

1. Llama a `get_workflow_details` y guarda el resultado completo en `<workflow>.workflow.json`.
2. Escribe `<workflow>.evidence.json`:
   ```json
   {
     "version": "<versionId>",
     "validate_workflow": {"errors": 0, "evidence": "<resultado textual>"},
     "missing_credentials": ["<nodo que necesita credencial y no tiene>"],
     "acceptance": [
       {"id": "AC1", "pass": true, "execution_id": "<id>", "evidence": "<extracto de la salida>"},
       {"id": "AC3", "execution_id": "<id>", "judge": {"criterion_id": "AC3", "score": 2, "evidence": "<cita>", "reason": ""}}
     ],
     "criteria": {
       "R3": {"score": 0, "evidence": "<idempotencia/reintentos frente al contrato>", "fix": ""},
       "C5": {"score": 0, "evidence": "<expresiones revisadas>", "fix": ""},
       "S2": {"score": 0, "evidence": "<legibilidad del flujo>", "fix": ""},
       "S3": {"score": 0, "evidence": "<lógica repetida o no>", "fix": ""}
     }
   }
   ```
   Pon puntajes honestos. El script calcula el resto (G2, G4, R1, R2, R4, C1–C4, S1) desde el JSON del workflow.
3. Si el `expect` de un criterio no es determinista (calidad de un texto, tono, relevancia), aplica el prompt del juez del estándar **tal cual**, una vez por criterio, y guarda su JSON en `judge`.
4. Corre `EVALUAR evaluar <contract> <workflow.json> <evidence> --out <workflow>.report.v<N>.yaml`.
5. Registra la fila `data_table_row` de la salida con `add_data_table_rows`. Una fila por ciclo.
6. Umbrales: LISTO con 90 o más y gates OK; OBSERVACIONES de 70 a 89 y gates OK; NO_CUMPLE con menos de 70 o un gate fallido. Con NO_CUMPLE o menos de 90 se corrige y se vuelve a evaluar.

## Modo producción: revisar a los 7 o 30 días

Aplica la sección 5 del estándar a un workflow activo. En n8n solo lees, salvo la fila de registro.

1. **Ubicar el workflow y su contrato.**
   - Resuelve el ID con `search_workflows` y lee el workflow con `get_workflow_details`.
   - Busca su `<nombre>.contract.json` en `specs/*/`. Si no tiene contrato, dilo: la revisión se hace igual, pero sin poder verificar el resultado de negocio contra `side_effects`.
   - Si el workflow está inactivo, informa que no hay ejecuciones de producción que revisar y termina.
2. **Ventana.** Los días que te pasaron (7 por defecto). `startedAfter` = ahora − N días.
3. **Tasa de éxito.**
   - `search_workflow_executions` con `workflowId` y `startedAfter`, paginando con `nextCursor` hasta traer todas.
   - Tasa = `success` / (`success` + `error` + `crashed`). No cuentes `running`, `waiting` ni `canceled`.
   - Objetivo: 98 % o más. Con menos de 5 ejecuciones, informa la tasa y marca "muestra insuficiente".
4. **Errores por tipo y tendencia.**
   - Para cada ejecución fallida (hasta 20, las más recientes), `get_workflow_execution` da el nodo y el mensaje.
   - Agrupa por nodo y mensaje. Tendencia: primera mitad de la ventana contra la segunda.
5. **Resultado de negocio.**
   - Toma hasta 3 ejecuciones exitosas recientes. Para cada `side_effect` del contrato, confirma con `get_workflow_execution` que el nodo que lo produce tuvo salida real.
   - Si una herramienta conectada lo permite (leer la Data Table o la planilla destino), verifica el efecto en el sistema destino.
   - Di qué verificaste y cómo.
6. **Registrar.**
   - Escribe `specs/<carpeta del contrato>/<nombre>.revision-<N>d-<AAAA-MM-DD>.md` con la tasa, los errores agrupados, la tendencia y la verificación de negocio.
   - Agrega la fila: `version` = `versionId` actual; `verdict` = `REVISION_<N>D_OK` o `REVISION_<N>D_BAJO_UMBRAL`; `score` = tasa × 100, redondeada; `failures_json` = errores agrupados; `date` = ahora.
7. **Si baja del umbral** (tasa menor a 98 % o un efecto de negocio sin verificar): en tu respuesta, propón los criterios de aceptación nuevos o corregidos que cubrirían los errores. No edites contratos ni el plan: el usuario decide si se reabre el plan.

---
name: n8n-build
description: Automatiza en n8n un contexto, enunciado o premisa, con contrato y evaluación de cumplimiento. Úsalo con /n8n-build <enunciado, ruta a un .md/.txt o carpeta specs/... para iterar>, o cuando el usuario pida "automatizá esto en n8n" o "creá los workflows para...". Delega en el subagente architect, resuelve sus preguntas con el usuario y muestra los reportes de cumplimiento.
---

# /n8n-build

Orquestas el subagente `architect`. Él redacta los contratos, construye, prueba y evalúa. Tú haces de puente con el usuario y compruebas el resultado.

## Pasos

1. **Obtener el enunciado.**
   - Si el argumento es una carpeta `specs/...` con `plan.md`, el plan es el enunciado. Lee su frontmatter: si no dice `estado: aprobado`, no construyas; dile al usuario que lo apruebe con `/n8n-agent:n8n-plan specs/<carpeta>`. Si está aprobado, pásale al subagente la ruta de la carpeta y el `plan.md` **completo y textual**. Si la carpeta ya tiene contratos, es una iteración: pásale también lo que el usuario pidió (por ejemplo, reintentar porque ya creó una credencial). Si lo que pide cambia el proceso (otra regla, otro efecto, otro disparador), no lo pases al subagente: va por `/n8n-agent:n8n-plan specs/<carpeta>`.
   - Si el argumento es otra carpeta `specs/...`, es una iteración. Pásale la ruta al subagente junto con lo que el usuario quiere cambiar.
   - Si es una ruta a un `.md` o `.txt` que existe, léelo completo y úsalo como enunciado.
   - Si es otra cosa, el argumento es el enunciado.
   - Si no hay argumento, o el enunciado es vago y al architect le faltaría casi todo, ofrece pasar por `/n8n-agent:n8n-plan`, que entrevista al usuario y arma el plan antes de construir. Si prefiere seguir sin plan, pide el enunciado con AskUserQuestion.

2. **Lanzar el subagente** con la herramienta Agent y `subagent_type: "n8n-agent:architect"`. El prompt lleva:
   - El enunciado **textual y completo**, sin resumir.
   - `owner`: el usuario de esta sesión.
   - El contexto que el usuario ya dio en la conversación: proyecto, destinatarios, servicios preferidos.

3. **Si responde `PREGUNTAS PENDIENTES`:**
   - Muestra en una línea la interpretación parcial y la ruta de los contratos propuestos.
   - Haz las preguntas con AskUserQuestion: una pregunta por punto, hasta 4 por llamada, con sus opciones y la recomendada primero.
   - Envía las respuestas al **mismo** subagente con SendMessage, citando las palabras del usuario, y pídele que actualice los contratos y siga desde la fase 5. No lances un subagente nuevo.
   - Si hay `plan.md`, agrega las respuestas al plan (en la sección que corresponda y una línea en Historial) para que siga siendo la fuente de verdad.
   - Repite si vuelve a preguntar.

4. **Comprobar antes de mostrar.** No te bases solo en lo que reporta el subagente. Para cada workflow:
   - Vuelve a correr `node "${CLAUDE_PLUGIN_ROOT}/compliance/evaluar.mjs" evaluar <contract> <workflow.json> <evidence>` sobre los archivos de la carpeta `specs/...`. El veredicto y el puntaje tienen que coincidir con el último `report.v<N>.yaml`.
   - Confirma con `get_workflow_details` del MCP de n8n (el del plugin o un conector n8n de claude.ai, el que esté en la sesión) que el workflow existe, que está **inactivo** y que su `versionId` es el que figura en el reporte.
   - Confirma con `get_data_table_rows` que la Data Table `cumplimiento-workflows` tiene la fila de esa versión.
   - Si algo no coincide, díselo al usuario tal cual. No lo corrijas a mano.

5. **Mostrar el resultado:**
   - El veredicto de cada workflow, primero.
   - Los reportes YAML.
   - Lo pendiente y los pasos manuales.
   - El link a la carpeta `specs/...`.
   - Si algún veredicto es NO_CUMPLE, no lo presentes como terminado.
   - Si la carpeta tiene `plan.md` y el usuario quiere cambiar el proceso, el cambio va por `/n8n-agent:n8n-plan specs/<carpeta>`, que reabre el plan y pide aprobarlo de nuevo.
   - Si el veredicto es LISTO u OBSERVACIONES, recuérdale al usuario que, cuando active el workflow, puede programar `/n8n-agent:n8n-revision` a los 7 y a los 30 días.

## Límites

- No actives, publiques ni archives workflows desde este skill. Activar es un pedido aparte que el usuario tiene que confirmar explícitamente.
- Si no hay ninguna conexión a n8n en la sesión (ni el servidor del plugin ni un conector n8n de claude.ai), díselo al usuario: el servidor del plugin se configura con `/plugin configure n8n-agent@rmr` (URL del MCP y token de la instancia). No intentes crear workflows por otra vía.

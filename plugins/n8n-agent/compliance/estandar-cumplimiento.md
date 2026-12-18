# Estándar de cumplimiento para workflows n8n

Tres piezas: (1) contrato, (2) rúbrica con pesos, (3) bloque de prompt para el agente arquitecto.

---

## 1. Contrato del workflow (el arquitecto lo produce ANTES de construir)

```yaml
contract_version: 1
workflow:
  name: ""                 # nombre final en n8n
  objective: ""            # una frase medible
  owner: ""
  criticality: low|medium|high

trigger:
  type: webhook|schedule|app_event|manual
  input_schema: {}         # JSON Schema de lo que recibe

outputs:
  side_effects:            # qué cambia en el mundo
    - system: ""
      action: ""           # ej. "crear ticket"
  return_schema: {}        # si responde algo

constraints:
  allowed_credentials: []
  allowed_systems: []
  idempotent: true|false
  max_duration_seconds: 0
  data_sensitivity: none|pii|financial

acceptance_criteria:       # mínimo 3; al menos 1 negativo
  - id: AC1
    critical: true
    given: ""              # entrada (pin data)
    expect: ""             # salida / efecto esperado
  - id: AC2
    critical: false
    given: "entrada malformada o vacía"
    expect: "rama de error, sin efectos laterales, notificación enviada"

error_handling:
  on_failure: notify|retry|dead_letter
  retries: 0
  notify_channel: ""
```

---

## 2. Rúbrica de evaluación

### Gates duros (cualquier fallo = NO CUMPLE, sin importar el puntaje)
| ID | Condición | Cómo se verifica |
|---|---|---|
| G1 | `validate_workflow` sin errores | herramienta n8n |
| G2 | Todas las credenciales asignadas y dentro de `allowed_credentials` | revisión del JSON |
| G3 | Todos los criterios `critical: true` pasan | `test_workflow` + pin data |
| G4 | Sin secretos en claro (tokens, keys en parámetros o Code nodes) | búsqueda en el JSON |

### Puntaje (0–100)
| Capa | Peso | Criterios (cada uno 0 / 1 / 2) |
|---|---|---|
| Funcional | 50 | % de criterios de aceptación no críticos que pasan, proporcional |
| Robustez | 20 | R1 rama de error definida · R2 casos negativos probados · R3 idempotencia/reintentos según contrato · R4 timeout y límites |
| Convenciones | 15 | C1 nombres de nodos descriptivos · C2 sticky note con objetivo · C3 tags · C4 sin nodos huérfanos/deshabilitados · C5 expresiones sin supuestos frágiles |
| Estructura | 15 | S1 un solo trigger claro · S2 flujo legible (sin cruces) · S3 sub-workflows para lógica repetida |

Escala por criterio: 0 = no cumple, 1 = parcial, 2 = cumple. Puntaje de cada capa = (suma / máximo) × peso.

### Umbrales
- **≥ 90** y gates OK: listo para producción
- **70–89** y gates OK: aceptable con observaciones
- **< 70** o gate fallido: se devuelve al arquitecto

### Juez LLM (solo para criterios no deterministas)
Usar siempre el mismo prompt, temperatura baja, salida JSON:
```
Evalúa la salida contra el criterio. Responde solo JSON:
{"criterion_id":"","score":0|1|2,"evidence":"cita concreta","reason":""}
2 = cumple por completo · 1 = cumple parcialmente · 0 = no cumple.
No premies longitud ni estilo; solo el criterio.
```

---

## 3. Formato de reporte (idéntico siempre)

```yaml
workflow: ""
version: ""
verdict: LISTO | OBSERVACIONES | NO_CUMPLE
score: 0
gates: {G1: pass, G2: pass, G3: fail, G4: pass}
layers: {funcional: 0, robustez: 0, convenciones: 0, estructura: 0}
failures:
  - id: AC2
    evidence: "execution_id / extracto"
    fix: "qué corregir"
```

Guardar cada reporte como fila en una Data Table de n8n (`workflow, version, verdict, score, failures_json, date`) para comparar versiones y detectar errores repetidos.

---

## 4. Bloque de prompt para el agente arquitecto

```
Antes de construir cualquier workflow:
1. Redacta el contrato (formato contract_version 1) y pídeme confirmación si falta
   información para objective, acceptance_criteria o constraints.
2. Construye el workflow cumpliendo el contrato.
3. Ejecuta validate_workflow y corrige hasta cero errores.
4. Prepara pin data por cada acceptance_criteria y ejecuta test_workflow.
5. Evalúa con la rúbrica (gates + puntaje) y entrega el reporte en el formato
   estándar. No declares "terminado" si el veredicto es NO_CUMPLE.
6. Si el puntaje es < 90, itera sobre los failures (máximo 3 ciclos) y reporta
   qué quedó pendiente.
Nunca marques un criterio como aprobado sin evidencia (resultado de test o execution_id).
```

---

## 5. Cumplimiento real post-despliegue (revisión a 7 y 30 días)
- Tasa de ejecuciones exitosas (`search_workflow_executions`): objetivo ≥ 98 %
- Errores por tipo y tendencia
- Verificación del resultado de negocio (el efecto lateral realmente ocurrió)
- Si baja de umbral: se reabre el contrato y se actualizan los criterios

---

## Anexo — Cómo se aplica en este proyecto

Ajustes al estándar para poder verificarlo de forma automática:

- **El contrato se guarda en JSON** (`<workflow>.contract.json`) con las mismas claves que el YAML de arriba. `evaluar.mjs contrato` lo valida y lo muestra en YAML.
- **Cada criterio de aceptación lleva `negative: true|false`**, para poder comprobar que hay al menos un caso negativo. Además se exige al menos un criterio `critical: true`.
- **`evaluar.mjs` calcula los gates, el puntaje y el veredicto.** El agente no hace esa cuenta. A partir del JSON del workflow, el script evalúa G2, G4, R1, R2, R4, C1, C2, C3, C4 y S1. G1, G3, los criterios de aceptación, R3, C5, S2 y S3 salen de la evidencia que aporta el agente (`execution_id`, resultado de `validate_workflow` o JSON del juez). Si un criterio no tiene evidencia, recibe 0.
- **Criterios evaluados por el juez LLM**: puntaje 2 = pasa, 1 = cuenta como medio criterio en la capa Funcional y no alcanza para un criterio crítico, 0 = no pasa.
- **Funcional sin criterios no críticos**: si todos los criterios son críticos, la capa Funcional se calcula sobre todos.

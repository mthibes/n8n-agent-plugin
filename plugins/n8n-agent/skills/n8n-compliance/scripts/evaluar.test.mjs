// node --test skills/n8n-compliance/scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateContract, evaluate } from './evaluar.mjs';

const contract = () => ({
  contract_version: 1,
  workflow: { name: 'alta-pedidos', objective: 'Registrar cada pedido válido en menos de 5 s', owner: 'equipo', criticality: 'medium' },
  trigger: { type: 'webhook', input_schema: { type: 'object', required: ['cliente'] } },
  outputs: { side_effects: [{ system: 'n8n data table', action: 'insertar pedido' }], return_schema: {} },
  constraints: { allowed_credentials: ['cred-gmail'], allowed_systems: ['gmail'], idempotent: true, max_duration_seconds: 60, data_sensitivity: 'pii' },
  acceptance_criteria: [
    { id: 'AC1', critical: true, negative: false, given: 'pedido válido', expect: 'fila insertada' },
    { id: 'AC2', critical: false, negative: true, given: 'pedido sin cliente', expect: 'rama de error, sin insertar' },
    { id: 'AC3', critical: false, negative: false, given: 'monto alto', expect: 'estado revisión' },
  ],
  error_handling: { on_failure: 'notify', retries: 0, notify_channel: 'gmail' },
});

const workflow = () => ({
  workflow: {
    name: 'alta-pedidos', versionId: 'v-1', tags: [{ name: 'pedidos' }],
    settings: { executionTimeout: 60, errorWorkflow: 'wf-err' },
    nodes: [
      { name: 'Nota', type: 'n8n-nodes-base.stickyNote', parameters: { content: 'Objetivo: registrar pedidos válidos y avisar si falla. Configurar credencial Gmail.' } },
      { name: 'Recibir pedido', type: 'n8n-nodes-base.webhook', parameters: { path: 'pedidos' } },
      { name: 'Validar campos', type: 'n8n-nodes-base.if', parameters: {} },
      { name: 'Guardar pedido', type: 'n8n-nodes-base.dataTable', parameters: {} },
      { name: 'Avisar rechazo', type: 'n8n-nodes-base.gmail', parameters: { sendTo: 'a@b.com' }, credentials: { gmailOAuth2: { id: 'cred-gmail', name: 'Gmail account' } } },
    ],
    connections: {
      'Recibir pedido': { main: [[{ node: 'Validar campos', type: 'main', index: 0 }]] },
      'Validar campos': { main: [[{ node: 'Guardar pedido', type: 'main', index: 0 }], [{ node: 'Avisar rechazo', type: 'main', index: 0 }]] },
    },
  },
});

const evidence = () => ({
  version: 'v-1',
  validate_workflow: { errors: 0, evidence: 'validate_workflow: valid=true, 0 errores' },
  missing_credentials: [],
  acceptance: [
    { id: 'AC1', pass: true, execution_id: '201', evidence: 'fila insertada' },
    { id: 'AC2', pass: true, execution_id: '202', evidence: 'rama false, sin insertar' },
    { id: 'AC3', pass: true, execution_id: '203', evidence: 'estado=revisión' },
  ],
  criteria: {
    R3: { score: 2, evidence: 'upsert por id de pedido' },
    C5: { score: 2, evidence: 'expresiones con ?? por defecto' },
    S2: { score: 2, evidence: 'flujo lineal izquierda a derecha' },
    S3: { score: 2, evidence: 'sin lógica repetida' },
  },
});

test('contrato válido pasa', () => assert.deepEqual(validateContract(contract()), []));

test('contrato con 2 criterios o sin negativo se rechaza', () => {
  const c = contract();
  c.acceptance_criteria = c.acceptance_criteria.slice(0, 2);
  assert.ok(validateContract(c).some((e) => e.includes('al menos 3')));
  const d = contract();
  d.acceptance_criteria.forEach((a) => { a.negative = false; });
  assert.ok(validateContract(d).some((e) => e.includes('negative: true')));
});

test('notify sin canal se rechaza', () => {
  const c = contract();
  c.error_handling.notify_channel = '';
  assert.ok(validateContract(c).some((e) => e.includes('notify_channel')));
});

test('caso completo da LISTO con 100', () => {
  const { report, data_table_row } = evaluate(contract(), workflow(), evidence());
  assert.equal(report.verdict, 'LISTO');
  assert.equal(report.score, 100);
  assert.deepEqual(report.failures, []);
  assert.equal(data_table_row.failures_json, '[]');
});

test('secreto en query string falla G4 y no se imprime entero', () => {
  const w = workflow();
  const secret = 'fhR0JQLVaQCCRA8UwnybxwPMSMrxNjfb0Iy';
  w.workflow.nodes.push({ name: 'Llamar flujo', type: 'n8n-nodes-base.httpRequest', parameters: { url: `https://x.com/run?api-version=1&sig=${secret}` } });
  w.workflow.connections['Guardar pedido'] = { main: [[{ node: 'Llamar flujo', type: 'main', index: 0 }]] };
  const { report } = evaluate(contract(), w, evidence());
  assert.equal(report.gates.G4, 'fail');
  assert.equal(report.verdict, 'NO_CUMPLE');
  assert.ok(!JSON.stringify(report).includes(secret));
});

test('header Authorization literal falla G4; expresión no', () => {
  const w = workflow();
  w.workflow.nodes[3].parameters = { headerParameters: { parameters: [{ name: 'Authorization', value: 'Bearer abcdefghijklmnopqrstuvwxyz123' }] } };
  assert.equal(evaluate(contract(), w, evidence()).report.gates.G4, 'fail');
  w.workflow.nodes[3].parameters = { headerParameters: { parameters: [{ name: 'Authorization', value: '={{ "Bearer " + $json.token }}' }] } };
  assert.equal(evaluate(contract(), w, evidence()).report.gates.G4, 'pass');
});

test('credencial fuera de allowed_credentials falla G2', () => {
  const c = contract();
  c.constraints.allowed_credentials = ['otra'];
  assert.equal(evaluate(c, workflow(), evidence()).report.gates.G2, 'fail');
});

test('credencial faltante declarada falla G2', () => {
  const e = evidence();
  e.missing_credentials = ['Guardar pedido'];
  assert.equal(evaluate(contract(), workflow(), e).report.gates.G2, 'fail');
});

test('criterio crítico aprobado sin execution_id no cuenta: G3 falla', () => {
  const e = evidence();
  delete e.acceptance[0].execution_id;
  const { report } = evaluate(contract(), workflow(), e);
  assert.equal(report.gates.G3, 'fail');
  assert.equal(report.verdict, 'NO_CUMPLE');
});

test('criterio sin evidencia recibe 0', () => {
  const e = evidence();
  delete e.criteria.S2;
  const { report } = evaluate(contract(), workflow(), e);
  assert.equal(report.criteria.S2, 0);
  assert.ok(report.failures.some((f) => f.id === 'S2'));
  assert.ok(report.score < 100);
});

test('juez con score 1 cuenta medio en funcional y no alcanza para crítico', () => {
  const e = evidence();
  e.acceptance[2] = { id: 'AC3', execution_id: '203', judge: { criterion_id: 'AC3', score: 1, evidence: 'falta el monto', reason: 'parcial' } };
  const { report } = evaluate(contract(), workflow(), e);
  assert.equal(report.layers.funcional, 37.5);
  const e2 = evidence();
  e2.acceptance[0] = { id: 'AC1', execution_id: '201', judge: { criterion_id: 'AC1', score: 1, evidence: 'x', reason: 'parcial' } };
  assert.equal(evaluate(contract(), workflow(), e2).report.gates.G3, 'fail');
});

test('nombres por defecto, sin tags, sin timeout ni rama de error bajan el puntaje', () => {
  const w = workflow();
  w.workflow.nodes[2].name = 'If';
  w.workflow.nodes[3].name = 'HTTP Request';
  w.workflow.connections = {
    'Recibir pedido': { main: [[{ node: 'If', type: 'main', index: 0 }]] },
    If: { main: [[{ node: 'HTTP Request', type: 'main', index: 0 }], [{ node: 'Avisar rechazo', type: 'main', index: 0 }]] },
  };
  w.workflow.tags = [];
  w.workflow.settings = {};
  const { report } = evaluate(contract(), w, evidence());
  assert.equal(report.criteria.C1, 0);
  assert.equal(report.criteria.C3, 0);
  assert.equal(report.criteria.R4, 0);
  assert.equal(report.criteria.R1, 0);
  assert.equal(report.verdict, 'OBSERVACIONES');
});

test('Respond to Webhook y Error Trigger no cuentan como triggers', () => {
  const w = workflow();
  w.workflow.nodes.push({ name: 'Responder 200', type: 'n8n-nodes-base.respondToWebhook', parameters: {} });
  w.workflow.nodes.push({ name: 'Al fallar', type: 'n8n-nodes-base.errorTrigger', parameters: {} });
  w.workflow.connections['Guardar pedido'] = { main: [[{ node: 'Responder 200', type: 'main', index: 0 }]] };
  w.workflow.connections['Al fallar'] = { main: [[{ node: 'Avisar rechazo', type: 'main', index: 0 }]] };
  assert.equal(evaluate(contract(), w, evidence()).report.criteria.S1, 2);
});

test('nodo huérfano y dos triggers se detectan', () => {
  const w = workflow();
  w.workflow.nodes.push({ name: 'Cada hora', type: 'n8n-nodes-base.scheduleTrigger', parameters: {} });
  w.workflow.nodes.push({ name: 'Paso suelto', type: 'n8n-nodes-base.set', parameters: {} });
  const { report } = evaluate(contract(), w, evidence());
  assert.equal(report.criteria.S1, 1);
  assert.ok(report.criteria.C4 < 2);
});

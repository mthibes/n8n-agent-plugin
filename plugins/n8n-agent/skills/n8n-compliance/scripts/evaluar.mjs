#!/usr/bin/env node
// Aplica ../estandar-cumplimiento.md de forma determinista.
//
//   node skills/n8n-compliance/scripts/evaluar.mjs contrato <contract.json>
//   node skills/n8n-compliance/scripts/evaluar.mjs evaluar <contract.json> <workflow.json> <evidencia.json> [--out <report.yaml>]
//
// `contrato`: valida el contrato y lo imprime en YAML. Sale con 1 si no cumple el formato.
// `evaluar`: calcula gates, capas, puntaje y veredicto. Escribe el reporte YAML en --out y
// imprime en stdout {"report": ..., "data_table_row": ...}. Sale con 2 si falta un archivo o no es JSON.

import { readFileSync, writeFileSync } from 'node:fs';

const ENUMS = {
  criticality: ['low', 'medium', 'high'],
  trigger: ['webhook', 'schedule', 'app_event', 'manual'],
  sensitivity: ['none', 'pii', 'financial'],
  onFailure: ['notify', 'retry', 'dead_letter'],
};
const JUDGED = ['R3', 'C5', 'S2', 'S3'];

// ---------- contrato ----------

export function validateContract(c) {
  const errs = [];
  const str = (v) => typeof v === 'string' && v.trim() !== '';
  const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (c?.contract_version !== 1) errs.push('contract_version debe ser 1');
  const w = c?.workflow ?? {};
  if (!str(w.name)) errs.push('workflow.name vacío');
  if (!str(w.objective)) errs.push('workflow.objective vacío');
  if (!str(w.owner)) errs.push('workflow.owner vacío');
  if (!ENUMS.criticality.includes(w.criticality)) errs.push(`workflow.criticality debe ser ${ENUMS.criticality.join('|')}`);
  const t = c?.trigger ?? {};
  if (!ENUMS.trigger.includes(t.type)) errs.push(`trigger.type debe ser ${ENUMS.trigger.join('|')}`);
  if (!obj(t.input_schema)) errs.push('trigger.input_schema debe ser un objeto (JSON Schema; {} si no recibe datos)');
  const o = c?.outputs ?? {};
  if (!Array.isArray(o.side_effects)) errs.push('outputs.side_effects debe ser una lista');
  else o.side_effects.forEach((s, i) => {
    if (!str(s?.system) || !str(s?.action)) errs.push(`outputs.side_effects[${i}] necesita system y action`);
  });
  if (!obj(o.return_schema)) errs.push('outputs.return_schema debe ser un objeto ({} si no responde)');
  const k = c?.constraints ?? {};
  if (!Array.isArray(k.allowed_credentials)) errs.push('constraints.allowed_credentials debe ser una lista');
  if (!Array.isArray(k.allowed_systems)) errs.push('constraints.allowed_systems debe ser una lista');
  if (typeof k.idempotent !== 'boolean') errs.push('constraints.idempotent debe ser true o false');
  if (!(Number.isInteger(k.max_duration_seconds) && k.max_duration_seconds > 0)) errs.push('constraints.max_duration_seconds debe ser un entero > 0');
  if (!ENUMS.sensitivity.includes(k.data_sensitivity)) errs.push(`constraints.data_sensitivity debe ser ${ENUMS.sensitivity.join('|')}`);
  const acs = c?.acceptance_criteria;
  if (!Array.isArray(acs) || acs.length < 3) errs.push('acceptance_criteria necesita al menos 3 criterios');
  else {
    const ids = new Set();
    acs.forEach((a, i) => {
      if (!str(a?.id)) errs.push(`acceptance_criteria[${i}].id vacío`);
      else if (ids.has(a.id)) errs.push(`acceptance_criteria: id repetido ${a.id}`);
      else ids.add(a.id);
      if (typeof a?.critical !== 'boolean') errs.push(`${a?.id ?? i}: critical debe ser true o false`);
      if (typeof a?.negative !== 'boolean') errs.push(`${a?.id ?? i}: negative debe ser true o false`);
      if (!str(a?.given)) errs.push(`${a?.id ?? i}: given vacío`);
      if (!str(a?.expect)) errs.push(`${a?.id ?? i}: expect vacío`);
    });
    if (!acs.some((a) => a?.negative === true)) errs.push('acceptance_criteria necesita al menos 1 criterio negative: true');
    if (!acs.some((a) => a?.critical === true)) errs.push('acceptance_criteria necesita al menos 1 criterio critical: true');
  }
  const e = c?.error_handling ?? {};
  if (!ENUMS.onFailure.includes(e.on_failure)) errs.push(`error_handling.on_failure debe ser ${ENUMS.onFailure.join('|')}`);
  if (!(Number.isInteger(e.retries) && e.retries >= 0)) errs.push('error_handling.retries debe ser un entero >= 0');
  if (e.on_failure === 'notify' && !str(e.notify_channel)) errs.push('error_handling.notify_channel vacío con on_failure: notify');
  return errs;
}

// ---------- análisis del JSON del workflow ----------

const unwrap = (wf) => wf?.workflow ?? wf; // acepta la salida de get_workflow_details o el workflow solo
const lastSeg = (type) => String(type ?? '').split('.').pop();
const isSticky = (n) => lastSeg(n.type) === 'stickyNote';
const isErrorTrigger = (n) => lastSeg(n.type) === 'errorTrigger';
const isTrigger = (n) => /trigger$/i.test(lastSeg(n.type)) || lastSeg(n.type) === 'webhook';

const DEFAULT_NAME = new RegExp(
  '^(' + [
    'If', 'Set', 'Code', 'HTTP Request', 'Merge', 'Switch', 'Filter', 'Edit Fields', 'Schedule Trigger', 'Webhook',
    'When .*', 'On form submission', 'Message a model', 'AI Agent', 'Basic LLM Chain', 'Execute Workflow',
    'Execute Workflow Trigger', 'No Operation, do nothing', 'Wait', 'Loop Over Items', 'Split Out', 'Aggregate',
    'Sort', 'Limit', 'Summarize', 'Respond to Webhook', 'Error Trigger', 'Sticky Note', 'Date & Time', 'Function',
    'Gmail', 'Google Sheets', 'Slack', 'Microsoft Outlook', 'Data table', 'Send Email',
  ].join('|') + ')\\s*\\d*$', 'i');

function connectionIndex(wf) {
  const hasOut = new Set();
  const hasIn = new Set();
  const errorOutWired = new Set();
  for (const [src, byType] of Object.entries(wf.connections ?? {})) {
    for (const outputs of Object.values(byType ?? {})) {
      (outputs ?? []).forEach((targets, outIdx) => {
        if (!targets?.length) return;
        hasOut.add(src);
        targets.forEach((t) => hasIn.add(t.node));
        if (outIdx > 0) errorOutWired.add(`${src}#${outIdx}`);
      });
    }
  }
  return { hasOut, hasIn, errorOutWired };
}

const SECRET_PATTERNS = [
  ['clave tipo sk-/pk-', /\b(?:sk|pk|rk)[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{16,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['token de GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['token de Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['API key de Google', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['Bearer literal', /Bearer\s+[A-Za-z0-9._~+/-]{20,}=*/],
  ['JWT literal', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['secreto en query string', /[?&](?:sig|signature|token|access_token|api[_-]?key|apikey|key|secret|password|client_secret)=([^&\s"'{}]{12,})/i],
  ['asignación de secreto en código', /\b(?:api[_-]?key|secret|password|passwd|token|client_secret)["']?\s*[:=]\s*["'][^"'{}$\s]{8,}["']/i],
];
const SECRET_KEY = /^(?:password|passwd|secret|token|api[_-]?key|apikey|access[_-]?token|client[_-]?secret|authorization|x-api-key)$/i;
const isExpression = (s) => s.startsWith('=') || s.includes('{{');
const mask = (s) => `${s.slice(0, 4)}***`;

function scanSecrets(nodes) {
  const hits = [];
  const walk = (node, val, path, parentKey) => {
    if (typeof val === 'string') {
      for (const [label, re] of SECRET_PATTERNS) {
        const m = val.match(re);
        if (m) { hits.push({ node: node.name, path, kind: label, sample: mask(m[1] ?? m[0]) }); return; }
      }
      if (parentKey && SECRET_KEY.test(parentKey) && !isExpression(val) && val.length >= 8) {
        hits.push({ node: node.name, path, kind: `parámetro "${parentKey}" literal`, sample: mask(val) });
      }
      return;
    }
    if (Array.isArray(val)) { val.forEach((v, i) => walk(node, v, `${path}[${i}]`, parentKey)); return; }
    if (val && typeof val === 'object') {
      // pares {name, value}, como los headers de HTTP Request
      if (typeof val.name === 'string' && typeof val.value === 'string' && SECRET_KEY.test(val.name)
          && !isExpression(val.value) && val.value.length >= 8 && !/^Bearer\s*$/i.test(val.value)) {
        hits.push({ node: node.name, path: `${path}.value`, kind: `header/campo "${val.name}" literal`, sample: mask(val.value) });
      }
      for (const [k, v] of Object.entries(val)) walk(node, v, path ? `${path}.${k}` : k, k);
    }
  };
  for (const n of nodes) walk(n, n.parameters ?? {}, 'parameters', null);
  return hits;
}

function credentialRefs(nodes) {
  const refs = [];
  for (const n of nodes) {
    for (const [type, ref] of Object.entries(n.credentials ?? {})) refs.push({ node: n.name, type, id: ref?.id ?? '', name: ref?.name ?? '' });
  }
  return refs;
}

// ---------- evaluación ----------

const score3 = (bad, total) => (bad === 0 ? 2 : total > 0 && bad / total <= 0.25 ? 1 : 0);

export function evaluate(contract, workflowRaw, ev) {
  const wf = unwrap(workflowRaw);
  const nodes = wf.nodes ?? [];
  const work = nodes.filter((n) => !isSticky(n));
  const { hasOut, hasIn, errorOutWired } = connectionIndex(wf);
  const failures = [];
  const fail = (id, evidence, fix) => failures.push({ id, evidence, fix });

  // G1
  const g1 = ev?.validate_workflow?.errors === 0 && typeof ev?.validate_workflow?.evidence === 'string' && ev.validate_workflow.evidence.trim() !== '';
  if (!g1) fail('G1', `validate_workflow: ${JSON.stringify(ev?.validate_workflow ?? 'sin evidencia')}`, 'Corregir hasta que validate_workflow devuelva cero errores y registrar el resultado.');

  // G2
  const allowed = new Set((contract.constraints?.allowed_credentials ?? []).map(String));
  const refs = credentialRefs(work);
  const g2Problems = [];
  for (const r of refs) {
    if (!r.id) g2Problems.push(`${r.node}: credencial ${r.type} sin id`);
    else if (!allowed.has(r.id) && !allowed.has(r.name)) g2Problems.push(`${r.node}: credencial "${r.name}" (${r.id}) fuera de allowed_credentials`);
  }
  for (const m of ev?.missing_credentials ?? []) g2Problems.push(`${m}: necesita credencial y no tiene`);
  const g2 = g2Problems.length === 0;
  if (!g2) fail('G2', g2Problems.join('; '), 'Asignar credenciales existentes que estén en allowed_credentials, o actualizar el contrato.');

  // Criterios de aceptación
  const results = new Map((ev?.acceptance ?? []).map((a) => [a.id, a]));
  const acValue = (ac) => {
    const r = results.get(ac.id);
    if (!r) return { v: 0, why: 'sin resultado de prueba' };
    if (typeof r.execution_id !== 'string' || r.execution_id.trim() === '') return { v: 0, why: 'sin execution_id: no cuenta como aprobado' };
    if (r.judge) {
      const j = r.judge;
      if (![0, 1, 2].includes(j.score) || typeof j.evidence !== 'string' || j.evidence.trim() === '') return { v: 0, why: 'juez sin score 0/1/2 o sin evidencia' };
      return { v: j.score / 2, why: `juez: ${j.reason ?? ''}`.trim(), exec: r.execution_id };
    }
    return { v: r.pass === true ? 1 : 0, why: r.evidence ?? '', exec: r.execution_id };
  };
  const acs = contract.acceptance_criteria ?? [];
  const evaluated = acs.map((ac) => ({ ac, ...acValue(ac) }));
  for (const { ac, v, why, exec } of evaluated) {
    if (v < 1) fail(ac.id, `${exec ? `execution_id ${exec}: ` : ''}${why}`, `Hacer que se cumpla: ${ac.expect}`);
  }
  const g3 = evaluated.filter((e) => e.ac.critical).every((e) => e.v === 1);

  // G4
  const secrets = scanSecrets(nodes);
  const g4 = secrets.length === 0;
  if (!g4) fail('G4', secrets.map((s) => `${s.node} ${s.path}: ${s.kind} (${s.sample})`).join('; '), 'Mover el valor a una credencial de n8n y referenciarla.');

  // Funcional
  const nonCrit = evaluated.filter((e) => !e.ac.critical);
  const pool = nonCrit.length ? nonCrit : evaluated;
  const funcional = pool.length ? (pool.reduce((s, e) => s + e.v, 0) / pool.length) * 50 : 0;

  // Criterios con evidencia del agente
  const judged = {};
  for (const id of JUDGED) {
    const c = ev?.criteria?.[id];
    const ok = c && [0, 1, 2].includes(c.score) && typeof c.evidence === 'string' && c.evidence.trim() !== '';
    judged[id] = ok ? c.score : 0;
    if (!ok) fail(id, 'sin evidencia', 'Aportar puntaje 0/1/2 con evidencia concreta.');
    else if (c.score < 2) fail(id, c.evidence, c.fix || 'Ver evidencia.');
  }

  // R1 rama de error
  const settings = wf.settings ?? {};
  const errorBranch = work.some((n) => n.onError === 'continueErrorOutput'
    && [...errorOutWired].some((k) => k.startsWith(`${n.name}#`)));
  const r1 = (settings.errorWorkflow && settings.errorWorkflow !== 'DEFAULT') || work.some(isErrorTrigger) || errorBranch ? 2
    : work.some((n) => n.onError === 'continueRegularOutput' || n.onError === 'continueErrorOutput') ? 1 : 0;
  if (r1 < 2) fail('R1', r1 ? 'onError configurado pero sin rama de error conectada' : 'sin errorWorkflow, Error Trigger ni salida de error conectada', 'Definir la rama de error según error_handling del contrato.');

  // R2 casos negativos probados
  const neg = evaluated.filter((e) => e.ac.negative);
  const negOk = neg.filter((e) => e.v === 1).length;
  const r2 = neg.length && negOk === neg.length ? 2 : negOk > 0 ? 1 : 0;
  if (r2 < 2) fail('R2', `${negOk}/${neg.length} criterios negativos aprobados con execution_id`, 'Probar todos los casos negativos con pin data.');

  // R4 timeout y límites
  const maxDur = contract.constraints?.max_duration_seconds;
  const to = settings.executionTimeout;
  const r4 = Number.isInteger(to) && to > 0 && to <= maxDur ? 2 : Number.isInteger(to) && to > 0 ? 1 : 0;
  if (r4 < 2) fail('R4', `settings.executionTimeout = ${to ?? 'no definido'}; max_duration_seconds = ${maxDur}`, 'Definir executionTimeout <= max_duration_seconds con setWorkflowSettings.');

  // C1 nombres descriptivos
  const badNames = work.filter((n) => DEFAULT_NAME.test(n.name));
  const c1 = score3(badNames.length, work.length);
  if (c1 < 2) fail('C1', `nombres por defecto: ${badNames.map((n) => n.name).join(', ')}`, 'Renombrar los nodos según lo que hacen.');

  // C2 sticky note con objetivo
  const stickies = nodes.filter(isSticky).map((n) => String(n.parameters?.content ?? ''));
  const c2 = stickies.some((s) => s.trim().length >= 40) ? 2 : stickies.length ? 1 : 0;
  if (c2 < 2) fail('C2', stickies.length ? 'sticky note demasiado corta' : 'sin sticky note', 'Agregar una sticky note con el objetivo y lo que hay que configurar.');

  // C3 tags
  const c3 = (wf.tags ?? []).length > 0 ? 2 : 0;
  if (c3 < 2) fail('C3', 'workflow sin tags', 'Agregar tags con update_workflow (addTags).');

  // C4 huérfanos y deshabilitados
  const disabled = work.filter((n) => n.disabled);
  const orphans = work.filter((n) => !hasOut.has(n.name) && !hasIn.has(n.name) && !(isTrigger(n) && work.length === 1));
  const c4bad = new Set([...disabled, ...orphans].map((n) => n.name));
  const c4 = c4bad.size === 0 ? 2 : c4bad.size === 1 ? 1 : 0;
  if (c4 < 2) fail('C4', `huérfanos o deshabilitados: ${[...c4bad].join(', ')}`, 'Conectar o eliminar esos nodos.');

  // S1 un solo trigger
  const triggers = work.filter((n) => isTrigger(n) && !isErrorTrigger(n));
  const s1 = triggers.length === 1 ? 2 : triggers.length > 1 ? 1 : 0;
  if (s1 < 2) fail('S1', `${triggers.length} triggers: ${triggers.map((n) => n.name).join(', ')}`, 'Dejar un solo trigger por workflow.');

  const layer = (scores, weight) => (scores.reduce((a, b) => a + b, 0) / (scores.length * 2)) * weight;
  const layers = {
    funcional: round1(funcional),
    robustez: round1(layer([r1, r2, judged.R3, r4], 20)),
    convenciones: round1(layer([c1, c2, c3, c4, judged.C5], 15)),
    estructura: round1(layer([s1, judged.S2, judged.S3], 15)),
  };
  const score = Math.round(layers.funcional + layers.robustez + layers.convenciones + layers.estructura);
  const gates = { G1: g1, G2: g2, G3: g3, G4: g4 };
  const gatesOk = Object.values(gates).every(Boolean);
  const verdict = !gatesOk || score < 70 ? 'NO_CUMPLE' : score >= 90 ? 'LISTO' : 'OBSERVACIONES';

  const rank = (id) => (id.startsWith('G') ? 0 : id.startsWith('AC') ? 1 : 2);
  failures.sort((a, b) => rank(a.id) - rank(b.id));
  const report = {
    workflow: wf.name ?? contract.workflow?.name ?? '',
    version: ev?.version ?? wf.versionId ?? '',
    verdict,
    score,
    gates: Object.fromEntries(Object.entries(gates).map(([k, v]) => [k, v ? 'pass' : 'fail'])),
    layers,
    criteria: { R1: r1, R2: r2, R3: judged.R3, R4: r4, C1: c1, C2: c2, C3: c3, C4: c4, C5: judged.C5, S1: s1, S2: judged.S2, S3: judged.S3 },
    failures,
  };
  const data_table_row = {
    workflow: report.workflow,
    version: report.version,
    verdict,
    score,
    failures_json: JSON.stringify(failures),
    date: new Date().toISOString(),
  };
  return { report, data_table_row };
}

const round1 = (x) => Math.round(x * 10) / 10;

// ---------- YAML mínimo para salida ----------

const scalar = (v) => {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return '""';
  const s = String(v);
  const plain = /^[A-Za-z_][A-Za-z0-9_.\-/ ]*$/.test(s) && s.trim() === s && !/^(true|false|null|yes|no|on|off)$/i.test(s);
  return plain ? s : JSON.stringify(s);
};
export function toYaml(v, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    if (!v.length) return ' []';
    return '\n' + v.map((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const [first, ...rest] = Object.entries(item);
        if (!first) return `${pad}- {}`;
        const head = `${pad}- ${first[0]}:${toYaml(first[1], indent + 4)}`;
        const tail = rest.map(([k, x]) => `${pad}  ${k}:${toYaml(x, indent + 4)}`);
        return [head, ...tail].join('\n');
      }
      return `${pad}-${toYaml(item, indent + 2)}`;
    }).join('\n');
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v);
    if (!entries.length) return ' {}';
    const inline = ` {${entries.map(([k, x]) => `${k}: ${scalar(x)}`).join(', ')}}`;
    if (indent > 0 && entries.every(([, x]) => x === null || typeof x !== 'object') && inline.length <= 80) return inline;
    return '\n' + entries.map(([k, x]) => `${pad}${k}:${toYaml(x, indent + 2)}`).join('\n');
  }
  return ` ${scalar(v)}`;
}
const yamlDoc = (o) => toYaml(o, 0).replace(/^\n/, '') + '\n';

// ---------- CLI ----------

function readJson(path, label) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) {
    console.error(`No se pudo leer ${label} (${path}): ${e.message}`);
    process.exit(2);
  }
}

function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'contrato' && args.length === 1) {
    const c = readJson(args[0], 'contrato');
    const errs = validateContract(c);
    if (errs.length) { console.error('Contrato inválido:\n- ' + errs.join('\n- ')); process.exit(1); }
    process.stdout.write(yamlDoc(c));
    return;
  }
  if (cmd === 'evaluar' && args.length >= 3) {
    const [cPath, wPath, ePath] = args;
    const outIdx = args.indexOf('--out');
    const c = readJson(cPath, 'contrato');
    const errs = validateContract(c);
    if (errs.length) { console.error('Contrato inválido, no se evalúa:\n- ' + errs.join('\n- ')); process.exit(1); }
    const { report, data_table_row } = evaluate(c, readJson(wPath, 'workflow'), readJson(ePath, 'evidencia'));
    if (outIdx !== -1 && args[outIdx + 1]) writeFileSync(args[outIdx + 1], yamlDoc(report));
    process.stdout.write(JSON.stringify({ report, data_table_row }, null, 2) + '\n');
    return;
  }
  console.error('Uso:\n  node skills/n8n-compliance/scripts/evaluar.mjs contrato <contract.json>\n  node skills/n8n-compliance/scripts/evaluar.mjs evaluar <contract.json> <workflow.json> <evidencia.json> [--out <report.yaml>]');
  process.exit(2);
}

if (/evaluar\.mjs$/.test(process.argv[1] ?? '')) {
  main(process.argv.slice(2));
}

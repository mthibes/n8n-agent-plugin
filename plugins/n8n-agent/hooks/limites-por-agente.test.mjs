import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./limites-por-agente.mjs', import.meta.url));

function hook(entrada) {
  const r = spawnSync(process.execPath, [HOOK], { input: typeof entrada === 'string' ? entrada : JSON.stringify(entrada) });
  return { code: r.status, stderr: r.stderr.toString() };
}

const PLANNER = 'n8n-agent:planner';
const ARCHITECT = 'n8n-agent:architect';

test('architect: publicar está bloqueado con cualquier conector', () => {
  for (const t of ['mcp__plugin_n8n-agent_n8n__publish_workflow', 'mcp__40d4338e-978b__archive_workflow']) {
    assert.equal(hook({ tool_name: t, agent_type: ARCHITECT }).code, 2, t);
  }
});

test('architect: construir y probar está permitido', () => {
  for (const t of ['mcp__x__create_workflow_from_code', 'mcp__x__test_workflow', 'mcp__x__add_data_table_rows']) {
    assert.equal(hook({ tool_name: t, agent_type: ARCHITECT }).code, 0, t);
  }
});

test('planner: escribir en n8n está bloqueado', () => {
  for (const t of ['mcp__x__create_workflow_from_code', 'mcp__x__update_workflow', 'mcp__x__test_workflow', 'mcp__x__add_data_table_rows', 'mcp__x__publish_workflow']) {
    const r = hook({ tool_name: t, agent_type: PLANNER });
    assert.equal(r.code, 2, t);
    assert.match(r.stderr, /solo lee en n8n/);
  }
});

test('planner: leer en n8n y usar herramientas locales está permitido', () => {
  for (const t of ['mcp__x__list_credentials', 'mcp__x__search_workflows', 'mcp__x__get_workflow_details', 'Read', 'Write', 'AskUserQuestion', 'Skill']) {
    assert.equal(hook({ tool_name: t, agent_type: PLANNER }).code, 0, t);
  }
});

test('planner: solo puede lanzar a architect', () => {
  assert.equal(hook({ tool_name: 'Agent', agent_type: PLANNER, tool_input: { subagent_type: ARCHITECT } }).code, 0);
  assert.equal(hook({ tool_name: 'Agent', agent_type: PLANNER, tool_input: { subagent_type: 'general-purpose' } }).code, 2);
  assert.equal(hook({ tool_name: 'Agent', agent_type: PLANNER, tool_input: {} }).code, 2);
  assert.equal(hook({ tool_name: 'Task', agent_type: PLANNER, tool_input: { subagent_type: 'Explore' } }).code, 2);
});

test('otras sesiones y agentes no se tocan', () => {
  assert.equal(hook({ tool_name: 'mcp__x__publish_workflow' }).code, 0);
  assert.equal(hook({ tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose' } }).code, 0);
  assert.equal(hook({ tool_name: 'mcp__x__update_workflow', agent_type: 'otro-agente' }).code, 0);
});

test('entrada ilegible se bloquea', () => {
  assert.equal(hook('no es json').code, 2);
});

test('agentes con el mismo nombre corto de otros plugins no se tocan', () => {
  assert.equal(hook({ tool_name: 'mcp__x__publish_workflow', agent_type: 'otro-plugin:architect' }).code, 0);
  assert.equal(hook({ tool_name: 'mcp__x__update_workflow', agent_type: 'planner' }).code, 0);
  assert.equal(hook({ tool_name: 'Agent', agent_type: 'n8n-agent:planner', tool_input: { subagent_type: 'otro-plugin:architect' } }).code, 2);
});

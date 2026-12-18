// PreToolUse: límites que el plugin impone a sus agentes, venga la herramienta
// del conector n8n que venga (plugin, claude.ai u otro). Se decide por el
// agent_type de la llamada; para cualquier otro agente o sesión, la llamada
// sigue su curso normal (permisos de la sesión). Si la entrada no se puede
// leer, se bloquea.
//
// - n8n-agent:architect (subagente): no publica, despublica, archiva ni restaura.
// - n8n-agent:planner (agente de la sesión): en n8n solo lee, y el único subagente
//   que puede lanzar es n8n-agent:architect.
import { readFileSync } from 'node:fs';

const PUBLICAR = /__(publish_workflow|unpublish_workflow|archive_workflow|restore_workflow_version)$/;
const ESCRIBIR_EN_N8N = new RegExp(
  '__(' +
    [
      'create_workflow_from_code', 'update_workflow', 'execute_workflow', 'test_workflow',
      'publish_workflow', 'unpublish_workflow', 'archive_workflow', 'restore_workflow_version',
      'create_data_table', 'rename_data_table', 'add_data_table_rows', 'add_data_table_column',
      'delete_data_table_column', 'rename_data_table_column',
      'create_agent', 'mutate_agent', 'delete_agent', 'publish_agent', 'unpublish_agent',
      'revert_agent', 'call_agent', 'update_agent_integration',
      'save_user_preference', 'update_user_preference', 'undo_user_preference',
    ].join('|') +
    ')$'
);
const LANZAR_AGENTE = /^(Agent|Task)$/;
const ARCHITECT = /^n8n-agent:architect$/;

const LIMITES = [
  {
    agente: ARCHITECT,
    motivo: (h) =>
      PUBLICAR.test(h) &&
      'Los workflows quedan inactivos; activarlos o publicarlos lo decide el usuario aparte.',
  },
  {
    agente: /^n8n-agent:planner$/,
    motivo: (h, input) =>
      (ESCRIBIR_EN_N8N.test(h) &&
        'El planner solo lee en n8n; construir lo hace el subagente n8n-agent:architect con un plan aprobado.') ||
      (LANZAR_AGENTE.test(h) &&
        !ARCHITECT.test(String(input?.subagent_type ?? '')) &&
        'El planner solo puede lanzar al subagente n8n-agent:architect.'),
  },
];

function bloquear(motivo) {
  process.stderr.write(motivo);
  process.exit(2);
}

let entrada;
try {
  entrada = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  bloquear('n8n-agent: no se pudo leer la entrada del hook; se bloquea la llamada por seguridad.');
}

const herramienta = String(entrada?.tool_name ?? '');
const agente = String(entrada?.agent_type ?? '');

for (const limite of LIMITES) {
  if (!limite.agente.test(agente)) continue;
  const motivo = limite.motivo(herramienta, entrada?.tool_input);
  if (motivo) bloquear(`n8n-agent: ${agente} no puede usar ${herramienta}. ${motivo}`);
}

process.exit(0);

// PreToolUse: el subagente n8n-architect nunca publica, despublica, archiva ni
// restaura workflows, venga la herramienta del conector que venga (plugin,
// claude.ai u otro). El matcher de hooks.json ya filtra esas herramientas;
// acá se decide por quién llama. Fuera del subagente, la llamada sigue su curso
// normal (permisos de la sesión). Si la entrada no se puede leer, se bloquea.
import { readFileSync } from 'node:fs';

const BLOQUEADAS = /__(publish_workflow|unpublish_workflow|archive_workflow|restore_workflow_version)$/;
const AGENTE = /(^|:)n8n-architect$/;

function bloquear(motivo) {
  process.stderr.write(motivo);
  process.exit(2);
}

let entrada;
try {
  entrada = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  bloquear('n8n-cumplimiento: no se pudo leer la entrada del hook; se bloquea la llamada por seguridad.');
}

const herramienta = String(entrada?.tool_name ?? '');
const agente = String(entrada?.agent_type ?? '');

if (BLOQUEADAS.test(herramienta) && AGENTE.test(agente)) {
  bloquear(
    `n8n-cumplimiento: el subagente ${agente} no puede usar ${herramienta}. ` +
      'Los workflows quedan inactivos; activarlos o publicarlos lo decide el usuario aparte.'
  );
}

process.exit(0);

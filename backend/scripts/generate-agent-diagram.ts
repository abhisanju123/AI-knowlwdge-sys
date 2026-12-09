import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { renderAgentDiagram } from '../src/modules/agent/agent.diagram.js';

const target = fileURLToPath(new URL('../../docs/agent-graph.md', import.meta.url));

/** `npm run agent:diagram` - rewrites docs/agent-graph.md from the real compiled graph. */
await writeFile(target, await renderAgentDiagram(), 'utf8');
process.stdout.write(`Wrote ${target}\n`);

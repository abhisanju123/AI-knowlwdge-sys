import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { renderAgentDiagram, renderAgentGraphSvg } from '../src/modules/agent/agent.diagram.js';

const markdown = fileURLToPath(new URL('../../docs/agent-graph.md', import.meta.url));
const picture = fileURLToPath(new URL('../../docs/agent-graph.svg', import.meta.url));

/** `npm run agent:diagram` - rewrites the diagram and its picture from the compiled graph. */
await writeFile(markdown, await renderAgentDiagram(), 'utf8');
await writeFile(picture, renderAgentGraphSvg(), 'utf8');
process.stdout.write(`Wrote ${markdown}\nWrote ${picture}\n`);

import { z } from 'zod';
import { generateSampleProject } from '../../state/sampleProject';
import { ToolError } from '../session';
import { ALL_TOOLS } from '../tools/index';
import type { ToolDef } from '../tools/framework';
import { defineTool } from '../tools/framework';

/**
 * Tools that name a file on the server's disk. A hosted server keeps projects itself, so they
 * go: opening and saving by path, and the drawing sheet, which writes an SVG to a path (it comes
 * back as a picture instead, in a later step).
 */
const LEFT_OUT = new Set(['project_open', 'project_save', 'project_new', 'drawing_render']);

/** A tool that may take a `path` to write to, without it: it only returns its result. */
function withoutPath(tool: ToolDef): ToolDef {
  const input = Object.fromEntries(Object.entries(tool.input).filter(([key]) => key !== 'path'));
  return { ...tool, input, run: (args, ctx) => tool.run({ ...args, path: undefined }, ctx) };
}

function needHosted<T>(hosted: T | undefined): T {
  if (!hosted) throw new ToolError('This server is not hosted.');
  return hosted;
}

const hostedOnly = [
  defineTool({
    name: 'project_new',
    title: 'New project',
    description:
      'Start an empty project (one ground floor, default building settings) under a new link. The project before keeps its own link and is left as it was. ' +
      'Every session starts with an empty project already, so this is only for starting over.',
    input: { generate_sample: z.boolean().optional().describe('Fill it with the built-in sample house (12 × 9 m, every system) instead of leaving it empty.') },
    mutates: false,
    perFloor: false,
    run: ({ generate_sample }, { session, hosted }) => {
      needHosted(hosted).startNew();
      if (generate_sample) {
        generateSampleProject(session.store);
        session.saveFile();
      }
      return { ok: true, sample: Boolean(generate_sample), project: needHosted(hosted).projectId };
    },
  }),

  defineTool({
    name: 'project_link',
    title: 'Link to the project',
    description:
      'The link that opens this project in the Comfort Draft web app. Give it to the user when the design is done. ' +
      'The project opens on the floor that is active now, so switch to the floor the user should see first (any tool with a "floor" argument does it). ' +
      'Anyone who has the link can open the project, so tell the user to share it only with people they trust.',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { hosted }) => ({ link: needHosted(hosted).link() }),
  }),

  defineTool({
    name: 'project_resume',
    title: 'Continue a project from its link',
    description: 'Replace the current project with an earlier one, named by the link project_link gave (or its id), and carry on working on it: later changes are saved to it.',
    input: { project: z.string().describe('The project link, e.g. https://co-draft.eu/app/#p=…, or the id after p=.') },
    mutates: false,
    perFloor: false,
    run: ({ project }, { hosted }) => {
      const context = needHosted(hosted);
      context.resume(project);
      return { ok: true, link: context.link() };
    },
  }),
] as ToolDef[];

/** The tools a hosted server offers: the whole set but the ones that name files, and the three that give a project its link. */
export function hostedTools(): ToolDef[] {
  const kept = ALL_TOOLS.filter((tool) => !LEFT_OUT.has(tool.name)).map((tool) => (tool.name === 'electrical_circuits_csv' ? withoutPath(tool) : tool));
  return [...kept, ...hostedOnly];
}

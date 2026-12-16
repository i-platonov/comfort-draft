import { ToolError } from '../session';
import type { ProjectSession } from '../session';
import type { HostedContext } from '../tools/framework';
import { ProjectFiles, projectIdFrom } from './files';

/**
 * Ties one MCP session to a project kept on the server. The project's file is attached to the
 * session, so every change is saved to it as the stdio server saves to its file; the file is
 * first written with the first change, so a session that only looks leaves nothing behind.
 */
export function createHostedContext(session: ProjectSession, files: ProjectFiles, publicUrl: string): HostedContext {
  let id = files.newId();
  session.attach(files.pathOf(id));
  const base = publicUrl.replace(/\/+$/, '');

  return {
    get projectId() {
      return id;
    },
    link() {
      session.saveFile();
      return `${base}/app/#p=${id}`;
    },
    resume(ref) {
      const wanted = projectIdFrom(ref);
      if (!wanted) throw new ToolError('Not a Comfort Draft project link: expected the link project_link gave, ending in #p=… .');
      if (!files.exists(wanted)) throw new ToolError('No project with that link. It may have been deleted; start a new one with project_new.');
      const file = files.pathOf(wanted);
      session.openFile(file);
      session.path = file;
      id = wanted;
    },
    startNew() {
      // A new id, not the old one emptied: whoever holds the old link keeps their project.
      session.newProject();
      id = files.newId();
      session.attach(files.pathOf(id));
    },
  };
}

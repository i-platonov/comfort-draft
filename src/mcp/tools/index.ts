import { analysisTools } from './analysis';
import { constructionTools } from './construction';
import { electricalTools } from './electrical';
import { elementTools } from './elements';
import type { ToolDef } from './framework';
import { heatingTools } from './heating';
import { plumbingTools } from './plumbing';
import { projectTools } from './project';
import { surfaceTools } from './surfaces';
import { ventilationTools } from './ventilation';

export const ALL_TOOLS: ToolDef[] = [
  ...projectTools,
  ...constructionTools,
  ...heatingTools,
  ...ventilationTools,
  ...plumbingTools,
  ...electricalTools,
  ...surfaceTools,
  ...elementTools,
  ...analysisTools,
] as ToolDef[];

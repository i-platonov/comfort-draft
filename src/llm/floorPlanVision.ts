import type { RawExtractedFloorPlan, RawExtractedOpening, RawExtractedWall } from '../geometry/floorPlanExtraction';

/**
 * Stored in localStorage, not the persisted zustand store — an API key isn't design
 * data, shouldn't ride along in an exported/shared project file, and needs no
 * migration machinery. Client-side-only for now: the app is a static site with no
 * backend to hold a server-side secret, so the key lives in the user's own browser and
 * is sent straight to the model provider from there.
 */
const GEMINI_API_KEY_STORAGE_KEY = 'ufh-designer-gemini-api-key';
const ANTHROPIC_API_KEY_STORAGE_KEY = 'ufh-designer-anthropic-api-key';
const OPENAI_API_KEY_STORAGE_KEY = 'ufh-designer-openai-api-key';

function readStoredKey(storageKey: string): string {
  try {
    return localStorage.getItem(storageKey) ?? '';
  } catch {
    return '';
  }
}

function writeStoredKey(storageKey: string, key: string): void {
  try {
    if (key) localStorage.setItem(storageKey, key);
    else localStorage.removeItem(storageKey);
  } catch {
    // Private browsing / storage disabled — the key just won't survive a reload.
  }
}

export const getStoredGeminiApiKey = () => readStoredKey(GEMINI_API_KEY_STORAGE_KEY);
export const setStoredGeminiApiKey = (key: string) => writeStoredKey(GEMINI_API_KEY_STORAGE_KEY, key);

export const getStoredAnthropicApiKey = () => readStoredKey(ANTHROPIC_API_KEY_STORAGE_KEY);
export const setStoredAnthropicApiKey = (key: string) => writeStoredKey(ANTHROPIC_API_KEY_STORAGE_KEY, key);

export const getStoredOpenAiApiKey = () => readStoredKey(OPENAI_API_KEY_STORAGE_KEY);
export const setStoredOpenAiApiKey = (key: string) => writeStoredKey(OPENAI_API_KEY_STORAGE_KEY, key);

export interface FloorPlanExtractionRequest {
  /** A `data:image/...;base64,...` URL — the same string the raster background is stored as. */
  imageDataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

/**
 * Where the actual extraction call is made — the browser calling a model provider
 * directly with a key from local storage. A `backend` mode — the browser calling our own
 * server, which holds the key — is the planned next step once this app has a server at
 * all; `extractFloorPlan` is the one function that would need to switch on it, so nothing
 * else in the app needs to change when it lands.
 */
export type FloorPlanExtractionProvider = 'gemini-client' | 'claude-haiku-client' | 'openai-client';

const GEMINI_MODEL = 'gemini-3.6-flash';
/** Anthropic's fast/cheap model — plenty for structured extraction from a floor plan. */
const CLAUDE_MODEL = 'claude-haiku-4-5-20251001';
/** OpenAI's cheap vision-capable model — supports the same structured-JSON mode as Gemini. */
const OPENAI_MODEL = 'gpt-4o-mini';

/**
 * Fractional (0..1) coordinates are what the model is asked for, not pixels — a vision
 * model's internal image representation is very often resized from the original, and
 * asking it to reason in the original pixel grid it never actually saw invites drift.
 * Fractions of the image's own width/height are scale-invariant and convert to this
 * app's pixel space with one multiply. Both providers are asked for the same shape.
 */
interface VisionWall {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  thicknessFraction?: number;
}

interface VisionOpening {
  kind: 'door' | 'window';
  wallIndex: number;
  positionFraction: number;
  widthFraction: number;
}

interface VisionFloorPlanResponse {
  walls: VisionWall[];
  openings: VisionOpening[];
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    walls: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ax: { type: 'number' },
          ay: { type: 'number' },
          bx: { type: 'number' },
          by: { type: 'number' },
          thicknessFraction: { type: 'number' },
        },
        required: ['ax', 'ay', 'bx', 'by'],
      },
    },
    openings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['door', 'window'] },
          wallIndex: { type: 'integer' },
          positionFraction: { type: 'number' },
          widthFraction: { type: 'number' },
        },
        required: ['kind', 'wallIndex', 'positionFraction', 'widthFraction'],
      },
    },
  },
  required: ['walls', 'openings'],
};

const PROMPT = `You are extracting structural geometry from an architectural floor plan image.

Identify every wall as a straight line segment, and every door and window as an opening cut into one of those walls.

Coordinates: use FRACTIONS of the image width and height (0.0 to 1.0), not pixels — (0,0) is the top-left corner, (1,1) is the bottom-right corner.

Rules:
- Represent each wall as its own straight segment. Break a wall at every corner or T-junction — one entry per straight run, never a single entry for a bent or L-shaped wall.
- Almost every wall in a floor plan is exactly horizontal or exactly vertical relative to the others, even where the plan itself is drawn slightly rotated on the page. Read each wall's endpoints as precisely as you can against the pixel grid, and where two walls visibly meet at a corner or T-junction, give both walls the exact same coordinate at that shared point — do not let them fall even a few pixels short of or past each other.
- A real wall is drawn as a uniform, continuous black or dark grey line (often a double line with hatching between), forming the outer perimeter and the boundaries between rooms. This image may ALSO show colored pipe/duct routing (spirals, loops, curved runs in red, blue, orange, teal, etc.), dimension lines, arrows, circles, room-name labels, or equipment boxes drawn on top of or near the walls — none of these are walls, however wall-like a short straight segment of one might look in isolation. If a stretch of what should be a wall is obscured by a colored overlay, use the wall line visible on either side of it to infer where the hidden segment runs, rather than tracing the overlay itself.
- Only include a wall you are reasonably confident is a real structural wall. When genuinely unsure whether something is a wall or an overlay, leave it out — a missing wall is easy to add by hand afterward, a wall invented from a pipe or a label is not.
- "thicknessFraction" is the wall's drawn thickness as a fraction of image width, if you can estimate it; omit it if unsure.
- For each door or window, set "wallIndex" to the 0-based index of the wall (in the "walls" array you're returning) it's cut into, "positionFraction" to where along that wall it sits (0 at the wall's first point, 1 at its second), and "widthFraction" to the opening's width as a fraction of image width.
- Ignore furniture, fixtures, dimension lines, text and annotations — only walls, doors and windows.
- Return ONLY the JSON matching the schema, with no markdown code fences and no commentary before or after it. If you find no walls, return empty arrays.`;

function extractInlineData(imageDataUrl: string): { mimeType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(imageDataUrl);
  if (!match) {
    throw new Error('Expected a base64 data URL (the raster background is always stored as one).');
  }
  return { mimeType: match[1], data: match[2] };
}

/**
 * Pulls the first balanced `{...}` object out of a model's text reply. Gemini's
 * schema-constrained mode returns pure JSON, but Claude has no equivalent here and
 * sometimes wraps its answer in a code fence or a stray sentence despite being asked not
 * to — this recovers the object either way instead of failing the whole extraction.
 */
function extractJsonObject(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Could not find a JSON object in the model response.');
  }
  return candidate.slice(start, end + 1);
}

function toRawExtractedFloorPlan(
  parsed: VisionFloorPlanResponse,
  naturalWidth: number,
  naturalHeight: number,
): RawExtractedFloorPlan {
  const walls: RawExtractedWall[] = (parsed.walls ?? []).map((wall) => ({
    a: [wall.ax * naturalWidth, wall.ay * naturalHeight],
    b: [wall.bx * naturalWidth, wall.by * naturalHeight],
    thicknessPx: typeof wall.thicknessFraction === 'number' ? wall.thicknessFraction * naturalWidth : undefined,
  }));

  const openings: RawExtractedOpening[] = (parsed.openings ?? []).map((opening) => ({
    kind: opening.kind,
    wallIndex: opening.wallIndex,
    positionFraction: opening.positionFraction,
    widthPx: opening.widthFraction * naturalWidth,
  }));

  return { walls, openings };
}

async function extractFloorPlanWithGeminiClient(
  request: FloorPlanExtractionRequest,
  apiKey: string,
): Promise<RawExtractedFloorPlan> {
  if (!apiKey) {
    throw new Error('No Gemini API key set.');
  }

  const { mimeType, data } = extractInlineData(request.imageDataUrl);

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: PROMPT }, { inline_data: { mime_type: mimeType, data } }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Gemini request failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const payload = await response.json();
  const text: string | undefined = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Gemini returned no extraction result.');
  }

  const parsed = JSON.parse(text) as VisionFloorPlanResponse;
  return toRawExtractedFloorPlan(parsed, request.naturalWidth, request.naturalHeight);
}

async function extractFloorPlanWithClaudeClient(
  request: FloorPlanExtractionRequest,
  apiKey: string,
): Promise<RawExtractedFloorPlan> {
  if (!apiKey) {
    throw new Error('No Claude API key set.');
  }

  const { mimeType, data } = extractInlineData(request.imageDataUrl);

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      // Anthropic's API otherwise blocks CORS from a browser origin — this app has no
      // server to proxy through yet, so the request has to go straight from the client.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 8192,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mimeType, data } },
            { type: 'text', text: PROMPT },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Claude request failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const payload = await response.json();
  const text: string | undefined = payload?.content?.[0]?.text;
  if (!text) {
    throw new Error('Claude returned no extraction result.');
  }

  const parsed = JSON.parse(extractJsonObject(text)) as VisionFloorPlanResponse;
  return toRawExtractedFloorPlan(parsed, request.naturalWidth, request.naturalHeight);
}

async function extractFloorPlanWithOpenAiClient(
  request: FloorPlanExtractionRequest,
  apiKey: string,
): Promise<RawExtractedFloorPlan> {
  if (!apiKey) {
    throw new Error('No OpenAI API key set.');
  }

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image_url', image_url: { url: request.imageDataUrl } },
          ],
        },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'floor_plan', schema: RESPONSE_SCHEMA, strict: false },
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`OpenAI request failed (${response.status}): ${body.slice(0, 300)}`);
  }

  const payload = await response.json();
  const text: string | undefined = payload?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('OpenAI returned no extraction result.');
  }

  const parsed = JSON.parse(extractJsonObject(text)) as VisionFloorPlanResponse;
  return toRawExtractedFloorPlan(parsed, request.naturalWidth, request.naturalHeight);
}

export async function extractFloorPlan(
  request: FloorPlanExtractionRequest,
  provider: FloorPlanExtractionProvider = 'gemini-client',
): Promise<RawExtractedFloorPlan> {
  switch (provider) {
    case 'gemini-client':
      return extractFloorPlanWithGeminiClient(request, getStoredGeminiApiKey());
    case 'claude-haiku-client':
      return extractFloorPlanWithClaudeClient(request, getStoredAnthropicApiKey());
    case 'openai-client':
      return extractFloorPlanWithOpenAiClient(request, getStoredOpenAiApiKey());
    default:
      throw new Error(`Unknown floor-plan extraction provider: ${provider satisfies never}`);
  }
}

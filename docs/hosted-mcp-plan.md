# Plan: Comfort Draft as a connector in the Claude app

**Goal.** Someone with no technical background opens the Claude app, attaches a picture of their
floor plan and asks: *"Design underfloor heating for my house."* Claude builds the walls from the
picture, asks what a drawing can't show, designs heating, ventilation, plumbing and electrics in
Comfort Draft, and replies with a link that opens the finished model on co-draft.eu.

**Where we are.** The design side exists: `src/mcp/` has 58 tools (walls, openings, floors, rooms,
heat loss, heating zones and routing, manifolds, ventilation, plumbing, electrical with auto-wiring,
`design_check`, drawing sheets). They drive the same store the app uses (`ProjectSession`), so every
number matches the app. But the server only runs locally over stdio and works on a file on disk,
and co-draft.eu is static files (Caddy serving `dist/`) with projects kept in each visitor's
browser. Nothing on the site can take a connection.

## The user's flow

1. **Once:** in the Claude app, Settings → Connectors → *Add custom connector* →
   `https://co-draft.eu/mcp`. (Custom connectors need a paid Claude plan, as far as we know:
   check before promising it. A listing in Anthropic's connector directory would remove this step
   later.)
2. Attach the plan (JPEG, PNG, a photo of a sketch) and ask.
3. Claude reads the plan and **says back what it read**: the outline and the main room sizes.
   The user confirms or corrects.
4. Claude builds the walls and openings, renders the plan, and compares it with the picture.
5. Claude asks the questions a drawing can't answer: where the house is (outdoor design
   temperature), what the walls are built of and how they're insulated, the windows, the heat
   source and flow temperature, and which floors are heated.
6. Claude designs: heat loss → heating zones → manifold → routing → flow → ventilation, plumbing,
   electrics → `design_check`.
7. Claude replies with a summary, the warnings `design_check` raised, and the link
   `https://co-draft.eu/app/#p=<id>`, presented as a **draft for an installer to check**.

## Architecture

```
Claude app ──HTTPS──► co-draft.eu/mcp ──► co-draft-mcp (Node)  ──► /data/projects/<id>.json
browser    ──HTTPS──► co-draft.eu/app/#p=<id> ──GET /api/projects/<id>──┘
```

- **A new service, `co-draft-mcp`:** a Node container beside `co-draft-frontend`. It serves:
  - `POST/GET/DELETE /mcp`: MCP over Streamable HTTP (`StreamableHTTPServerTransport` from the
    SDK already in `package.json`), one `ProjectSession` per MCP session (`Mcp-Session-Id`),
    dropped after an hour idle.
  - `GET /api/projects/:id`: the saved project JSON, for the app.
- **A project is a link, not an account.** The ID is 128 random bits (base64url), so knowing the
  link is the only access check, the same as a shared document link. After every change the
  session saves to `/data/projects/<id>.json` on a Docker volume, reusing `saveFile`'s atomic write.
  Files are enough at first; SQLite later if listing or cleanup needs it.
- **A hosted tool set:** `ALL_TOOLS` minus anything that touches the server's disk by path.
  - `project_open`, `project_save` and the `path` options of `electrical_circuits_csv` and
    `drawing_render` go.
  - New `project_link` returns the project's URL; new `project_resume` reopens a project by ID or
    link, so a later chat can carry on.
  - `project_export_json`, `project_import_json` and `project_undo` stay.
- **`drawing_render` returns a PNG as image content** (rendered server-side from the existing SVG,
  for example with `@resvg/resvg-js`), so Claude can *look at* what it built and compare it with
  the user's plan. That comparison is the main defence against misread drawings.
- **The app loads `#p=<id>`:** on start, fetch the project and load it the way *Load project*
  does (`mergePersistedStoreState`, as in `switchFloor`, `store.ts:5244`). If the browser already
  holds a non-empty project, ask before replacing it. The ID goes in the fragment, so it isn't
  sent in Referer headers or logged by the static server. The browser then works on its own copy.
  Saving changes back to the server is a later step.

## Reading the drawing: the hard part

- **Claude can't hand the picture to a tool.** It sees the attachment, but tool calls carry JSON,
  not the file. So Claude reads the plan itself and sends coordinates (`walls_add_outline`, then
  inner walls, then `openings_add`). The picture is not in Comfort Draft unless uploaded
  separately (see *Later*).
- **Accuracy:** dimension labels read well, positions judged by eye less so, and sketches least.
  The server instructions (`src/mcp/instructions.ts`) get a *from a picture* section:
  1. Find the dimension chains and the overall size first, and set the scale from them.
  2. Before drawing anything, state the outline and room sizes back to the user and ask.
  3. Draw, render (`drawing_render`), compare with the picture, and fix before going on.
  4. Never guess construction: ask, and offer typical values the user can accept.
  5. End by listing assumptions and `design_check` warnings; call the result a draft.
- **Measure it:** take 5–10 real plans (CAD export, scanned, phone photo, hand sketch), run the
  flow, and note wall-length error and how many corrections were needed. Tune the instructions
  from that.

## Abuse, privacy, limits

- **Open endpoint:** rate limits per IP in the Node server (sessions per hour, tool calls per
  session), a time limit per tool call (routing can be heavy), request and project size caps, and
  a disk quota.
- **Floor plans of homes are personal data** (an EU site, so GDPR applies): keep projects for a set
  time (for example 90 days since last opened), add a `project_delete` tool, and write a short
  privacy note on the landing page covering what is stored, for how long, and that anyone with the
  link can open it.
- **No login at first** (custom connectors can be authless). Add OAuth only if projects need owners.

## Deploy

- `Dockerfile`: a second target, `mcp` (node:22-alpine), bundling `src/mcp/http.ts` (new entry;
  `server.ts` stays as the stdio entry) with esbuild.
- `deploy/docker-compose.prod.yml`: service `co-draft-mcp` with volume `co-draft-data`, on
  `mameetus_default`.
- `.github/workflows/deploy.yml`: build and push the second image.
- **Outside this repo:** the mameetus Caddy on the server must route `co-draft.eu/mcp*` and
  `co-draft.eu/api/*` to `co-draft-mcp:3000`, with response buffering off for `/mcp`, which streams.

## Steps

1. **HTTP server, locally:** `src/mcp/http.ts`, sessions, storage, hosted tool set,
   `project_link` and `project_resume`. Tests: two sessions don't see each other's projects, a
   mutation is saved, unknown IDs give 404.
2. **App loads `#p=`:** fetch, confirm before replacing, load. Test with a project the MCP built.
3. **PNG render and picture instructions.** Try with the MCP Inspector, then Claude Desktop
   pointed at the local URL.
4. **Limits and privacy:** rate limits, caps, retention job, `project_delete`, privacy note.
5. **Deploy** behind co-draft.eu and try end to end from the Claude app with real plans.
6. **Tune** the instructions on the 5–10 test plans.

## Later

- An upload link (a tool returns a one-time URL where the user drops the plan image), so the plan
  shows as the background in the app.
- Saving changes made in the browser back to the server project, so the user and Claude can take
  turns.
- Listing in Anthropic's connector directory, OAuth, and a list of "my projects".

## Open questions

- How long to keep projects, and whether a link should expire.
- Whether anyone may use it, or only people with an invite code (which needs a simple token in
  the connector URL).
- Whether v1 needs the plan image as a background, or Claude's reading of it is enough.

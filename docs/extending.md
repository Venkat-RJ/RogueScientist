# Extending

## Use another model endpoint (no code)

Anything that implements `POST /chat/completions` with streaming and tool
calls: see `endpoints` in [configuration.md](configuration.md).

## Add a model provider

Use `endpointProvider` from `src/providers/openai.ts` for chat-completions endpoints with streaming tool calls. Register built-ins in `src/providers/registry.ts`. Keep tool execution, permission decisions and conversation state in Rogue Scientist. Cover the provider with a local HTTP fixture and a small live call when credentials are available.

## Add a machine for compute

Implement `ComputeProvider` (`src/compute/types.ts`): `discover()` says what
the machine is and whether it can be used, and `run(job, ctx)` carries one
job through and returns how it ended. Register it in
`src/compute/providers.ts`. The worker stages the job's inputs, keeps the
record and the log, and stops the job on request; the provider only has to
run the command where it runs and bring back the outputs, the metrics and
the usage. A machine that can cost money must refuse to start by itself
whatever could cost more than is free, as `src/compute/hf.ts` does.

## Read another application's history

Implement `HistorySource` (`src/discovery/types.ts`): `exists()`, `scan(known)`
returning changed and removed entries so scans stay incremental, and
`load(ref)` returning transcript items with `source: "native-history"`. Open
files and databases read-only. Register it in `src/discovery/index.ts`.

## Add a pane type

1. Add a variant to `PaneContent` in `src/workspace/layout.ts`.
2. Render it in `PaneBody` and describe its title in `describe()` in
   `src/ui/workspace-view.tsx`.
3. Add an action in `src/ui/actions.ts` so it shows up in the palette.

## Add a kind of panel to the board

A board panel is data in three places and a drawing in one.

1. Add the variant to `Panel` in `src/core/blocks.ts` and its checks to
   `panel()` there. Every source goes through `source()`, which keeps it under
   the conversation's directory. Add its form to `BLOCKS_HINT`: it is what
   `roguescientist help blocks` prints, where an agent reads the forms of the
   Board's panels. A lead is not given them at its start: the Laboratory hint
   (`LAB_HINT`) only points it to that command.
2. In `src/ui/kit/` (beside `plot.ts`, `runs.ts`, `cells.ts` and
   `score-view.ts`), write the pure function that turns the rows read for it
   into what is drawn. In `src/board/panels.ts`, name its columns in
   `columnsOf` (so the panel can say which column it is waiting for), and its
   title in `panelTitle`.
3. Draw it in `PanelView` in `src/ui/board-pane.tsx` with the components of
   `src/ui/kit`, and count its rows in `plotHeightFor`. A panel that is a
   picture (a heat map, a scatter, a drawing of the thing worked on) follows
   `src/ui/kit/chart.tsx`: draw the pixels with a pure function beside
   `rasterPlot` in `src/ui/kit/raster.ts`, at the size `useImageMode()` gives
   (the pixels of the pane, or two a character), hand them to `<image>`, and
   keep every number and name around the picture as text.
4. Test the function at several widths in `tests/board.test.tsx`, add it to
   the stand-in agent's board in `src/providers/sim.ts`, and capture it with
   `bun tools/shots.ts 25-board`.

Nothing in `src/board/feed.ts` changes for a new panel: it reads rows and
knows nothing of what is drawn from them.

## Add a command

Everything the palette lists comes from `buildActions` in `src/ui/actions.ts`.
Add an entry there. To give it a leader key, add it to the key map for the
mode in `src/ui/app.tsx` and to `MODE_KEYS` in `src/ui/overlays/help.tsx`,
which feeds both the on-screen menu and the help page.

An action that opens a pane can be refused: there may be no room for one. The
workspace then returns a refusal with a sentence for the person instead of a
pane. Pass the result through `app.did(...)`, which shows that sentence and
tells you whether the pane was opened, and close a dialog only when it was:

```ts
run: () => { if (app.did(ws.splitAuto({ type: "logs" }))) app.close() }
```

A setting is changed with `app.configure(raw => { ... })`. It returns whether
the change was written and shows the reason itself when it was not, so say
"saved" only when it returns true.

## Add a theme

Append one object to `THEMES` in `src/config/theme.ts`. Components use colour
roles (`accent`, `agent`, `good`, `warn`, `error`, `muted` ...), never literal
colours, so nothing else changes.

## Add a collaboration pattern

A pattern is a `WorkflowConfig`. Add a case to `patternWorkflow` in
`src/collab/runner.ts` and an entry to `PATTERNS` in
`src/ui/overlays/collab.tsx`, or simply write the workflow in the config file.

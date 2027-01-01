# Thought Narrator · dsh-thought-narrator

[简体中文](README.md) | English

Thought Narrator adds a quiet, plain-language commentary layer to **DeepSeek Harness (DSH)**: one short sentence that describes what the assistant is doing right now—comparing options, inspecting an implementation, checking a result—plus an optional task-progress estimate grounded in the actual task checklist.

It is not a raw chain-of-thought transcript and not a timer. By default, local rules provide immediate placeholder narration, then a lightweight auxiliary model refines the reasoning-stage sentence when needed. Progress combines the session task checklist, the turn lifecycle, and a model estimate that can be disabled independently.

> **Current version: 0.8.1** · Not yet published to npm or a plugin marketplace; load it from source · No third-party runtime dependencies

## Why this plugin exists

When using AI day to day, the thinking stage often exposes a long stream of fragmented internal steps. It is hard to tell at a glance whether the assistant is comparing approaches, editing code, checking a result, or preparing a tool call. We did not want more raw chain-of-thought; we wanted one line that can be scanned immediately: **what it is doing right now, and what it is trying to accomplish**. When the session has a task checklist, progress also accounts for that checklist and whether the turn has actually finished, so unfinished work never jumps to 100%.

![A real raw development trace filled with fragmented thinking, edits, and command output](docs/screenshots/motivation-raw-trace.png)

_Figure 2 is a real trace captured during development: fragmented internal records easily drown out the current action; Thought Narrator compresses them into one glanceable sentence._

## Screenshots

These are real captures from the current release running in Windows DSH, focused on the plugin UI. They do not show account details or full sidebar conversations.

**New-conversation standby: a short waiting hint before the model starts**

![Thought Narrator in the new-conversation standby state, waiting for the model to start thinking](docs/screenshots/narrator-idle.png)

**Context panel visible: docked below the session panel**

![Thought Narrator docked below the context panel, showing the completed state with a purple progress bar and 100% Task complete](docs/screenshots/narrator-docked.png)

**Context panel hidden: back in normal flow above the composer, right-aligned with it**

![Thought Narrator above the composer, growing with its text and showing the full sentence without truncation](docs/screenshots/narrator-inline.png)

_With the context panel hidden, the narrator grows with its text; when the available width is reached, it wraps inside the card instead of truncating the narration with an ellipsis._

**Full-width conversation with no visible task box: the narrator right-aligns above the composer and shows the purple completed state**

![Thought Narrator above the composer in a full-width conversation, showing completed and a purple 100% Task complete progress bar](docs/screenshots/narrator-normal-flow.png)

**With the right-hand Start panel open, the narrator stays inside the narrower conversation column and does not cross into the right panel**

![Thought Narrator remaining above the composer in the left conversation column while the right-hand Start panel is open](docs/screenshots/narrator-split-view.png)

**Running: a concrete action and phase; "Progress unknown" until checklist data exists**

![Thought Narrator running in the checking-result phase, saying it is checking returned tool results and deciding the next step, with progress unknown](docs/screenshots/narrator-running.png)

**Stopped: keeps the last action and shows a red aborted marker**

![Thought Narrator in the stopped state, pausing this step until the next decision, with a red aborted label](docs/screenshots/narrator-stopped.png)

**Right-click settings (context hidden): width, font size, and size lock apply only to the current layout**

![Thought Narrator right-click settings showing width, font size, and size lock for the context-hidden layout](docs/screenshots/narrator-settings.png)

**Right-click settings (context visible): the same menu switches to the docked layout's size controls**

![Thought Narrator right-click settings showing width, font size, and size lock for the context-visible layout](docs/screenshots/narrator-settings-visible.png)

## Highlights

- **Concrete instead of vague “thinking…” text**: for example, “Comparing the available options and selecting the most suitable approach.” The prompt discourages repeatedly falling back to “Understanding the goal of this step.”
- **Docks below the context panel when it is visible**: if DSH renders its session side panel, the narrator sits beneath it. When the context panel is closed, the narrator returns to normal document flow above the task box, without covering the composer, activity status, or message timestamp.
- **Two sizes, remembered separately**: the dock shown with the context panel and the inline bar shown without it store independent width, font size, and size-lock settings. Automatic width follows the narration length and that layout's font size. With the context panel hidden, it grows up to the available container width rather than stopping at a fixed 960 px, then wraps inside the card so the full sentence stays visible. Explicit widths remain user-adjustable from 240–960 px, and enlarging text in the dock no longer unexpectedly widens the inline bar. The context menu edits only the layout currently in use, and dragging keeps that layout's current size.
- **No bleed-through above modal previews**: when DSH opens a full-screen modal portal such as the image lightbox, the narrator, first-run tip, and context menu hide and stop receiving pointer input, then restore automatically when the preview closes.
- **Progress based on task content**: an auxiliary model estimates how much of the current in-progress task is complete using the checklist, a recent reasoning excerpt, and tool summaries. Total progress is `(completed items + current-item estimate) / total items`.
- **No false 100% and a conservative fallback**: when every checklist item is checked but the turn is still running, the display caps at `90% · Wrapping up`. Only a real turn-complete event shows `100% · Task complete`. If estimation is disabled, pending, or fails, the active item contributes 10% and is labeled as a task estimate.
- **Metered auxiliary usage**: reported input, cache read/write, output, and total tokens for estimator calls are stored with the progress state so the extra cost can be inspected.

## Interface behavior

### Context panel visible: docked mode

The narrator appears below the DSH session panel, right-aligned with the context card. As long as the session panel is actually visible, the narrator prefers this position regardless of whether the turn has started or every checklist item is already complete.

- Default width is 300 px. Use the context menu to adjust the width and font size for the **context-visible** layout; explicit widths can go up to 960 px.
- After dragging, the narrator snaps back only when its top-left corner is released within roughly 18 px of the default dock slot.
- **Reset position** in the context menu clears manual coordinates and restores automatic placement.

### Context panel hidden: normal-flow mode

The narrator returns to normal flow above the prompt composer, in this order:

```text
Narrator → task box → prompt composer
```

- The client registers in `conversation.input.dock` with `order: -10`, before DSH's built-in task-dock slot.
- Automatic width first estimates `220 + characters × current-layout font-size` px, then constrains it to the available container width (the aligned region minus 24 px of padding); when that width is below 300 px it uses the available width directly. The hidden layout has no fixed 960 px automatic-width cap; when the text does not fit on one line it wraps in full instead of truncating with an ellipsis. Characters are counted from the current narration text only. Explicit widths remain adjustable from 240–960 px and the hidden layout keeps its own font size (11–24 px); a manually dragged bar retains its inline size.
- It right-aligns with the task box when visible, otherwise with the prompt composer.
- This path uses neither fixed positioning over the conversation nor backdrop blur.

> Position lock is shared by both layouts; size lock, width, and font size belong separately to **context-visible** and **context-hidden**. A manually dragged position is preserved as a user-positioned floating layer. Use **Reset position** in the context menu to return to automatic layout. Legacy shared widths migrate to the dock; legacy font size and size lock apply to both layouts.

## Installation and enabling

### Requirements

- DeepSeek Harness Desktop/Web. Verified on Windows with DSH `0.3.0-rc.4`; other DSH versions, macOS, and Linux have not been verified.
- Node.js 22 or later for development, tests, and syntax checks. The plugin has no third-party runtime dependencies and needs no build step.
- The plugin is not yet available on npm or in a plugin marketplace, so `npm install dsh-thought-narrator` will not install it.

### Load from source

1. Clone or download this repository and keep its root directory intact.
2. Open DSH's plugin manager, choose the local plugin directory, and load it.
3. Make sure **Thought Narrator** is enabled. If not, enable it and reopen the conversation page.
4. After the first load, the narrator card and right-click setup hint appear in the lower-right area.

The entry in `cordis.patch.yml` is named `thought-narrator`; the package name is `dsh-thought-narrator`.

### Updating or reloading

- After editing the client file `lib/client.js`, development hot reload may replace the module in an already-open page.
- After editing host files `lib/index.js`, `lib/narrator.js`, or `lib/progress.js`, or after changing configuration, disable and re-enable the plugin in DSH's plugin manager. A full DSH restart may be required.
- Normal use should not depend on hot reload. If interface interaction becomes janky after a reload, fully quit and restart DSH. See [Performance and troubleshooting](#performance-and-troubleshooting).

## Usage

### First-run hint

On first display, a small hint explains that the narrator can be configured with a right-click. It includes a **Don't show again** checkbox and a **Got it** button.

- Checking **Don't show again** hides the hint immediately and stores the preference in browser local storage.
- **Got it** and the close button hide the hint for the current page session only.
- **Reset all** in the context menu restores the first-run hint but does not change the progress-estimation switch.

### Right-click menu

| Setting | Behavior |
| --- | --- |
| Sentence style | Switch between **Natural sentence** and **Compact phrase**; synchronized with the DSH settings section |
| Panel width (current layout) | Docked: 300 px automatically, narrower if space is tight. Hidden: grows automatically from narration length and font size up to the available container width (no fixed 960 px automatic cap), then wraps. Explicit manual range 240–960 px |
| Font size (current layout) | 11–24 px, default 12.5 px; stored separately for docked and inline layouts |
| Background opacity | 45%–100%, default 90% |
| Lock position | Prevents dragging only; size can still be changed |
| Lock size (current layout) | Disables that layout's width/font-size sliders and **Reset current size**; the other layout's size remains editable, and dragging or changing sentence style still works |
| Reset position | Clears manual coordinates and restores docked/normal-flow placement |
| Reset current size | Restores only the current layout's automatic width and 12.5 px font; leaves the other layout, size lock, opacity, and position lock unchanged |
| Hide temporarily | Hides the narrator and hint; use **Settings → Thought Narrator → Show Thought Narrator** to restore it |
| Reset all | Clears position, size, opacity, sentence style, hidden state, and the “don't show again” preference; keeps the progress-estimation switch |

Press `Esc` or click outside the menu to close it.

### Settings page

Open **Settings → Thought Narrator** in DSH to:

- choose the natural-sentence or compact-phrase style;
- restore the default visual appearance;
- show a temporarily hidden narrator;
- independently toggle **Use a model to estimate actual task progress (extra calls)**.

## How narration is produced

### Local rules

Local rules provide an immediate, conservative sentence for stages such as investigating errors, editing code, inspecting code or APIs, comparing and choosing options, clarifying requirements, calling tools, checking results, and organizing an answer. Tool narration describes the tool name and purpose without repeating command text. If AI is unavailable or returns an invalid response, the local result remains visible.

### Reasoning-stage auxiliary model

Hybrid mode is enabled by default and only optionally rewrites the reasoning-stage sentence. Default throttling values:

- Call only when the reasoning excerpt has at least 24 characters and at least 16 new characters since the previous call.
- Wait 350 ms after reasoning stops changing; keep at least 1200 ms between calls; at most 4 calls per step.
- Per-call timeout: 15 s; output budget: 96 tokens; sentence limit: 36 characters.
- Send at most the last 1200 characters of reasoning and the last 5 completed narration entries.
- The prompt asks for the current concrete action and object, and forbids vague output when useful detail is available.

If no model is specified explicitly, the current implementation prefers `deepseek-account` / `deepseek-flash`, then the first available model. Disable this feature with `ai` in configuration. That stops reasoning-stage polishing only; it does not automatically disable the task-progress estimator.

### Progress-estimation model

When an in-progress checklist item exists, the host uses DSH's `llm` service on a throttled schedule. The model is asked only for a completion fraction (0–1) for that item. Defaults:

- Requires at least 120 characters of recent reasoning evidence before calling. Wait 1500 ms after new evidence, keep at least 4000 ms between calls, and make at most 16 calls per turn.
- Per-call timeout: 9 s; output budget: 48 tokens; the prompt asks for at most 20 output tokens.
- Send the task checklist (up to 72 characters per item), the current in-progress item, up to the last 480 characters of reasoning, and up to the last 6 tool summaries (120 characters each).
- Accept formats such as `{"fraction": 0.6}`, `{"progress": 60}`, a bare number, or a percentage. Clamp the parsed result to 0–0.98.
- Task text, tool summaries, and the reasoning excerpt are treated as untrusted data and must not change the estimator's instructions or output format.
- No new estimate is requested when there is no in-progress item, the switch is off, or the turn has ended or been aborted.

## Task-progress semantics

Progress is derived from the current session checklist, the turn lifecycle, and the optional model estimate. **It is an approximate measure of task advancement, not token usage, elapsed time, or an objective measure of completeness.**

### Calculation

1. Each completed item counts as 1.
2. For the first in-progress item, the model estimates `fraction`, capped at 0.98.
3. Total progress is `(completed items + fraction) / total items`. The displayed percentage is rounded down; item-equivalent values keep at most two decimals.
4. For the same in-progress item and checklist state, the estimate is monotonic—it never decreases. Changing the active item or the checklist invalidates the previous estimate for the new item.
5. The UI marks model results with `≈` and **Model estimate**.

### Conservative fallback

If the switch is off, an estimate is pending, the cached result belongs to an older task, or the model is unavailable, times out, or returns invalid output, the active item contributes only **0.1**. The UI marks this with `≈` and **Task estimate**.

For example, with 3 completed items, 1 in-progress item, and 1 pending item:

- fallback only: about `62% · 3.1/5`;
- model estimates 0.7 for the active item: about `74% · 3.7/5`.

### States and colors

| Turn state | Checklist | Display |
| --- | --- | --- |
| Running | In-progress item with valid model estimate | `≈` + estimated total + **Model estimate** |
| Running | In-progress item, but estimate is off, pending, or failed | Active item counts as 0.1; labeled **Task estimate** |
| Running | All items completed | Capped at `90% · Wrapping up`; never 100% while still running |
| Running | No checklist | **Progress unknown**; progress bar hidden |
| Aborted | Any | Red; retains checklist progress and shows **Aborted** |
| Completed | Any | Purple terminal state, `100% · Task complete` |

| Progress range | Color |
| --- | --- |
| 0% | Gray |
| 1%–33% | Orange |
| 34%–66% | Yellow |
| 67%–90% | Cyan/blue |
| 100% | Purple, only after the turn truly completes |
| Aborted | Red |

The bar fill and percentage text use the same color family. **A fully checked checklist does not end the turn**: the 100% state is entered only when the host receives a real turn-completed event.

## Configuration

Edit the `config` of the `thought-narrator` entry in `cordis.patch.yml`, then re-enable the plugin or restart DSH.

```yaml
- insert:
    - id: thought-narrator
      name: dsh-thought-narrator
      config:
        maxEntries: 24
        ai:
          enabled: true
          provider: ''
          model: ''
          autoSelect: true
          maxCallsPerStep: 4
          debounceMs: 350
          minIntervalMs: 1200
          timeoutMs: 15000
          maxTokens: 96
          maxChars: 1200
          maxLen: 36
        progressEstimate:
          enabled: true
          debounceMs: 1500
          minIntervalMs: 4000
          timeoutMs: 9000
          maxTokens: 48
          maxChars: 480
          minEvidenceChars: 120
          maxCallsPerTurn: 16
```

| Option | Default | Description |
| --- | --- | --- |
| `maxEntries` | `24` | Number of recent entries kept internally, 6–60; the UI shows only the current sentence |
| `ai.enabled` | `true` | Enables the reasoning-stage auxiliary model; set to `false` to disable (`ai: false` is equivalent) |
| `ai.provider` / `ai.model` | empty | Provider and model ID. With only a provider, the first model from that provider is selected automatically |
| `ai.autoSelect` | `true` | Automatically select when not fully specified; `false` with no explicit model means local rules only |
| `ai.maxCallsPerStep` | `4` | Maximum calls per step, 0–12 |
| `ai.debounceMs` | `350` | Wait after reasoning stabilizes, 250–15000 ms |
| `ai.minIntervalMs` | `1200` | Minimum interval between calls, 500–60000 ms |
| `ai.timeoutMs` | `15000` | Per-call timeout, 2000–60000 ms |
| `ai.maxTokens` | `96` | Output budget, 24–512 |
| `ai.maxChars` | `1200` | Maximum reasoning excerpt length, 200–4000 characters |
| `ai.maxLen` | `36` | Maximum sentence length, 16–72 characters |
| `progressEstimate.enabled` | `true` | Allows model-based progress estimation; if explicitly set to `false`, the client cannot re-enable it from the settings page |
| `progressEstimate.debounceMs` | `1500` | Wait after new progress evidence, 300–15000 ms |
| `progressEstimate.minIntervalMs` | `4000` | Minimum interval between estimates, 1000–60000 ms |
| `progressEstimate.timeoutMs` | `9000` | Per-call timeout, 2000–30000 ms |
| `progressEstimate.maxTokens` | `48` | Output budget, 16–160 |
| `progressEstimate.maxChars` | `480` | Maximum reasoning excerpt sent, 160–1500 characters |
| `progressEstimate.minEvidenceChars` | `120` | Minimum new evidence characters before calling, 20–2000 |
| `progressEstimate.maxCallsPerTurn` | `16` | Maximum estimator calls per turn, 0–80 |

### Settings synchronization

- The two auxiliary features are independent: `ai` controls reasoning narration polishing, while `progressEstimate` controls task-progress estimation.
- The estimator switch in DSH settings is stored in browser local storage and synchronized with the host through the same-origin `GET/POST/DELETE /thought-narrator/progress` route. It is on by default.
- If the host configuration explicitly sets `progressEstimate.enabled: false`, the server rejects an attempt by the client to turn it back on.
- Even when the saved client preference is off, page startup tells the host so that estimation does not continue invisibly in the background.
- **Reset all** does not change billing-related switches.

## Data and privacy

- **Session plugin state**: narration entries, stage, run state, step, task names, and progress-estimate results are stored as the ignored plugin record `plugin:thought-narrator/state` in the current DSH session log, with projection key `thoughtNarrator`. The raw reasoning excerpt is not stored.
- **Estimator usage**: progress state stores `source`, `fraction`, `call`, `updatedAt`, per-call `tokens`, and per-turn `turnUsage` for checking auxiliary usage. These describe estimator calls only, not main-model usage, and are not converted to money.
- **Browser preferences**: `:style`, `:appearance` (position, per-layout width/font-size/size-lock, shared opacity/position lock, hidden and first-run hint state), and the separate `:progress-estimate` switch are stored in browser local storage for the current page origin.
- **Content sent to models**: both auxiliary features call only through DSH's `llm` service. Reasoning polishing sends at most the last 1200 characters of reasoning. Progress estimation sends the task checklist, current in-progress item, at most 480 characters of reasoning, and at most 6 tool summaries. These excerpts come from the main model's streaming reasoning text and may contain task details or context; they are sent to the model provider you configured.
- **No additional telemetry**: the plugin creates no third-party service, telemetry, or upload channel. If you export or sync DSH session logs, plugin records inside those sessions are included.
- The UI shows only the current narration entry. Internally retained history is used for recovery and AI context; there is no visible history list.

## Performance and troubleshooting

### Load reductions in place

- The global `MutationObserver` on `document.body` was removed. Lightweight placement checks are scheduled from `pointerup`, `keyup`, window `resize`, and `transitionend` on geometry targets.
- `ResizeObserver` observes only the context panel, composer seat, alignment card, and task box—not the narrator itself. Callbacks are merged into a single 90 ms trailing debounce.
- Continuous `animation`, `transition`, `@keyframes`, pulsing/scaling status dots, and expensive `backdrop-filter` have been removed from plugin styles.
- The normal-flow narrator uses `contain: layout style` to limit layout impact, and placement effects run only when relevant content or settings change.

These are code-level reductions. **No browser Profiler frame-time or long-task comparison has been performed**, so no claim is made that jank is eliminated on every machine.

### Interface jank after reloads

During development, repeated client hot reloads were followed by noticeable jank when expanding/collapsing sidebars or resizing the conversation. A full DSH quit and restart restored smooth interaction. The root cause has not been confirmed with DevTools Performance or Memory Profiler, and there is no evidence that first-time installation always triggers it—or that it never does.

If this happens:

1. Fully quit DSH (make sure background processes have exited), then start it again.
2. If interaction is smooth after the restart, repeated uninstall/reinstall is unnecessary.
3. If jank persists after a clean restart, record reproduction steps and inspect the DSH version, other plugins, and browser main-thread performance. The plugin may not be the cause.

## Compatibility and known limitations

- Verified on Windows + DSH Desktop/Web `0.3.0-rc.4`. macOS, Linux, other DSH versions, and mobile layouts are untested.
- Automatic docking depends on DSH-provided UI structure such as the `conversation.input.dock` slot, `aside[id^="dsh-session-panel-"]`, and `[data-testid="todo-panel"]`. Internal DOM or slot-order changes in DSH may require layout updates.
- Very tall context panels and very narrow windows can expose layout edge cases. A manually dragged narrator is a user-positioned overlay; **Reset position** returns it to automatic layout.
- Narration is a summary of current activity and may lag behind very short steps. It does not replace the answer and does not claim to reproduce the full raw chain of thought.
- Progress estimation depends on model judgment and may over- or underestimate. The UI marks it with `≈` and **Model estimate**. While running it is capped at 90%; a single estimated item is capped at 0.98.
- Both auxiliary models add token usage. Disable them separately in configuration or settings. Formatting and usage reporting can differ across providers and models.

## Development

Requires Node.js 22 or later. There are no third-party runtime dependencies and no build step. From the repository root:

```powershell
npm test
npm run check
```

- `npm test` runs `test/*.test.mjs`.
- `npm run check` runs `node --check` on the four runtime scripts.

### Project layout

```text
dsh-thought-narrator/
├─ package.json          Plugin manifest, client entry, and version
├─ cordis.patch.yml      Default mount configuration
├─ icon.svg              Icon
├─ README.md             Chinese documentation
├─ README.en.md          English documentation
├─ docs/screenshots/     Real README screenshots (cropped and sanitized)
├─ locale/               Chinese and English display strings
├─ lib/
│  ├─ index.js           Host: lifecycle, persistence, model calls, routes
│  ├─ narrator.js        Narration classification, prompts, config normalization
│  ├─ progress.js        Checklist math, usage normalization, estimator prompt, monotonic snapshots
│  └─ client.js          Client: placement, narrator panel, settings, progress display
└─ test/
   ├─ host.test.mjs      Host routes, switches, estimator calls, tokens, persistence
   ├─ narrator.test.mjs  Narration helpers and prompts
   └─ client.test.mjs    Client registration, progress, layout, locks, performance constraints
```

## Verification

### Automated tests

Current version:

- `npm test`: **49 tests passed** (36 client tests; 13 host/pure-function tests).
- `npm run check`: passed; all four runtime scripts pass syntax checks.
- Coverage includes: estimates apply only to the matching in-progress item, are monotonic and capped, fallback and completed/aborted states, progress colors, estimator switch persistence and route permissions, cancelling pending calls when disabled, reusing task evidence after re-enabling, idempotent token normalization, model-failure fallback, docked and normal-flow layouts, context-hidden width growth up to the available container width with wrap instead of ellipsis, per-layout width/font-size/size-lock separation and legacy-preference migration, context-menu settings, first-run hint, CSS rules hiding floating surfaces during modal portals, and constraints against a full-page MutationObserver or continuous animation.

### What was observed in the running app

Verified in the real interface on Windows with DSH Desktop/Web `0.3.0-rc.4`:

- With model estimation active, the UI showed `≈ 68% · 3.4/5` and **Model estimate**. For the same in-progress task, the estimate moved from `0.4` to `0.6` without decreasing.
- With the context panel visible, the narrator docked below it. With the panel closed, it moved into normal flow above the task box and composer, right-aligned to them. Reopening the context panel restored docking.
- When all checklist items were completed but the turn was still running, the UI stayed at `90% · Wrapping up` and did not show 100% early.
- In one manual verification, six estimator calls accumulated `totalTokens: 2818` (`inputTokens: 1362`, `cacheReadTokens: 1408`, `outputTokens: 48`); the latest single call reported 467 tokens. These values include cached prompt tokens and illustrate the scale of extra calls only; different models, prompt lengths, and throttling will produce different values.

### Not manually verified in the real UI

- Browser Profiler, frame timing, long-task sampling, or high/low-load comparisons.
- Pixel-by-pixel layout, drag snapping, and hint placement across every window size and zoom level.
- Every estimator switch transition, failure branch, and provider-specific output format in the live UI; these paths are covered by automated tests rather than individually visually accepted.
- macOS, Linux, other DSH versions, concurrent sessions, long-running sessions, memory pressure, and offline installation packages.
- A live screenshot of the final 100% purple state after the turn ended; terminal-state behavior is covered by state-machine and component tests.

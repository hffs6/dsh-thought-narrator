# Thought Narrator · dsh-thought-narrator

English | [简体中文](README.md)

A calm “thought narrator” for **DeepSeek Harness (DSH)**: one short, concrete sentence that tells you what the assistant is doing right now—what it is inspecting, which options it is comparing, which part of the implementation it is changing—and roughly where the current task stands.

> **Current version: 0.8.1** · Not yet published to npm or a plugin marketplace; load it from source. No third-party runtime dependencies and no build step.

## Why this plugin exists

When an AI assistant thinks, it can leave behind a long trail of small, fragmented steps. It is hard to tell at a glance whether it is comparing options, changing code, checking a result, or preparing to call a tool. Thought Narrator replaces that noise with one calm sentence: **what is it doing right now, and why?**

![A real development-time trace: a screen full of fragmented thoughts, edits, and command outputs](docs/screenshots/motivation-raw-trace.png)

_This is a real development-time trace screenshot: scattered internal records are easy to get lost in. Thought Narrator condenses them into one sentence you can scan._

## Highlights

- **Concrete, not just “Thinking…”**: prefers specific actions and objects, such as “Comparing the available options” or “Checking the test results”.
- **One line at a time**: shows only the current narration instead of repeating the raw chain of thought, and does not cover messages, the composer, elapsed time, or timestamps.
- **Adapts to the layout**: docks below the context panel when it is visible; otherwise returns above the composer and right-aligns with the task dock or prompt card. Long text grows wider, then wraps in full when space runs out.
- **Grounded task progress**: combines the session task checklist with whether the turn is actually finished. While the turn is still running, a fully checked list stops at `90% · Finishing`; `100% · Task complete` appears only after the turn really ends.
- **Honest about estimates**: task progress is approximate and marked with `≈`. With no checklist it shows “Progress unknown”; a stopped turn is marked “Stopped” in red.
- **Optional model help**: use local narration only, or let an auxiliary model make the action descriptions more specific and estimate how far the current task has progressed. The two optional features have independent switches.
- **Make it yours**: right-click the narrator to switch sentence style, resize it, change opacity, lock its position or size, hide it, or reset it. Dock and hidden sizes are remembered separately.
- **No clash with dialogs**: when DSH opens a full-screen image viewer or another modal, the narrator hides automatically and comes back afterward.

## Screenshots

Real screenshots from the current version running in Windows DSH.

**Context panel visible: docked below it**

![Thought Narrator docked below the context panel, showing a completed purple progress bar](docs/screenshots/narrator-docked.png)

**Context panel hidden: above the composer, growing to fit the text**

![Thought Narrator above the composer, growing with its text so the full narration and progress remain visible](docs/screenshots/narrator-inline.png)

**Running: a concrete action and phase; “Progress unknown” when no checklist is available**

![Thought Narrator in the running state, checking code and interfaces, with progress unknown](docs/screenshots/narrator-running.png)

**Preparing a tool call: says what the next step is meant to do before running it**

![Thought Narrator preparing a tool call, explaining that it will run a command to verify changes or gather runtime information, with progress unknown](docs/screenshots/narrator-tool-step.png)

**Stopped: keeps the last action and shows a red stopped marker**

![Thought Narrator stopped, showing the last action and a red stopped label](docs/screenshots/narrator-stopped.png)

**Right-click settings: width, font size, size lock, and progress estimation for the current layout**

![Thought Narrator right-click settings for style, width, font size, opacity, position and size locks, and progress estimation](docs/screenshots/narrator-settings.png)

<details>
<summary>More screenshots</summary>

**First-run idle state**

![Thought Narrator in a new idle conversation, waiting for the model to start](docs/screenshots/narrator-idle.png)

**Completed: purple bar and “Task complete”**

![Thought Narrator at the upper right of a full-width conversation, showing the purple completed state](docs/screenshots/narrator-normal-flow.png)

**With the right-side Start panel open: stays inside the conversation pane**

![Thought Narrator stays within the narrow conversation pane while the right Start panel is open](docs/screenshots/narrator-split-view.png)

**Right-click settings while the context panel is visible**

![Thought Narrator settings showing width, font size, and size lock for the context-visible dock](docs/screenshots/narrator-settings-visible.png)

</details>

## Installation

### Requirements

- DeepSeek Harness Desktop / Web. Verified on Windows with DSH `0.3.0-rc.4`; macOS, Linux, and other DSH versions are not yet verified.
- Node.js 22 or newer for development and tests only.

### Load from source

1. Clone or download this repository and keep the project root.
2. Open DSH's plugin manager and load this local plugin directory.
3. Make sure **Thought Narrator** is enabled, then reopen the conversation page if needed.
4. The first run shows a hint about right-click settings. Right-click the narrator anytime to change its look or hide it.

If an update does not appear, disable and re-enable the plugin in the plugin manager; if needed, restart DSH completely.

## Usage

### First-run hint

The first visit explains that you can right-click the narrator:

- Tick **Don't show again** to hide the hint permanently.
- Click **Got it** or the close button to hide it for this page session only.
- Right-click **Reset all** brings the hint back.

### Right-click menu

| Item | What it does |
| --- | --- |
| Sentence style | Switches between a natural sentence and a short phrase; also available in DSH Settings |
| Width / font size | Adjusts the current layout; docked and hidden layouts are stored separately |
| Background opacity | 45%–100% |
| Lock position | Prevents accidental dragging without blocking size adjustments |
| Lock size | Protects the current layout's width and font size |
| Reset position | Returns to automatic docking or the inline position above the composer |
| Reset current size | Resets only the current layout's width and font size |
| Hide temporarily | Hides the narrator; show it again from DSH Settings |
| Reset all | Resets position, appearance, hidden state, and the first-run hint record |

Press `Esc` or click outside the menu to close it.

### DSH Settings

Open **Settings → Thought Narrator** to:

- choose the natural-sentence or short-phrase style;
- turn **Estimate progress from actual tasks** on or off;
- show the narrator again if it was temporarily hidden;
- restore the default appearance.

## About task progress

Progress comes from the current session's task checklist. It is **not** token usage, elapsed time, or a strict measure of completion. When model estimation is enabled, an auxiliary model estimates how far the active task has progressed from the task details; it may overestimate or underestimate, so the value is marked with `≈`.

- **Running**: shows checklist progress and, when available, the current task estimate. If estimation is off, pending, or unavailable, it uses a conservative value labeled “Task estimate”.
- **Finishing**: when every task is checked but the turn is still running, progress is capped at `90% · Finishing`.
- **Complete**: `100% · Task complete` in purple appears only after DSH reports that the turn really finished.
- **Stopped**: red marker; the last progress is kept.
- **Progress unknown**: shown instead of a bar when there is no task checklist.
- The bar changes color across stages (gray, orange, yellow, cyan-blue, purple); red means stopped.

Model estimation makes additional calls and consumes tokens. Turn it off in DSH Settings or in the plugin configuration.

## Privacy

- No telemetry and no third-party server.
- Narration refinement and progress estimation use DSH's configured model service. When enabled, recent relevant reasoning excerpts, task list details, and tool summaries may be sent to your configured model provider and may contain task-specific or contextual information.
- Local narration alone, disabling estimation, or turning off model-assisted narration reduces or stops those calls.
- Narration text, phase, task progress, and estimation usage summaries are stored as plugin state in the current DSH session log; full raw reasoning text is not stored by the plugin.
- Position, size, style, hidden state, and feature switches are stored in browser local storage for the current origin.

## Optional configuration

To turn either optional model-backed feature off, edit the `thought-narrator` entry in `cordis.patch.yml`, then re-enable the plugin or restart DSH:

```yaml
- insert:
    - id: thought-narrator
      name: dsh-thought-narrator
      config:
        ai:
          enabled: true          # narration refinement; false turns it off
          provider: ''           # leave empty to auto-select
          model: ''
        progressEstimate:
          enabled: true          # task progress estimation; false turns it off
```

Turning off **Estimate progress from actual tasks** in DSH Settings stops new estimation calls. If `progressEstimate.enabled: false` is set in the config, the settings page cannot re-enable it.

## Compatibility and limits

- Verified on Windows + DSH `0.3.0-rc.4`; other platforms and versions are not guaranteed.
- Changes to DSH's interface could affect automatic placement. You can drag the narrator manually and restore the default position from its right-click menu.
- Narration is a live summary and may lag behind very short steps. It does not replace the answer itself.
- Progress estimation is subjective and may be off. Without a task checklist, the narrator does not guess a percentage.
- Auxiliary model features add token usage. Formatting of model responses may differ between providers.

## Development

Node.js 22+ is required. From the repository root:

```powershell
npm test
npm run check
```

Current status: **49 tests pass** and `npm run check` succeeds.

```text
dsh-thought-narrator/
├─ package.json          plugin manifest and version
├─ cordis.patch.yml      default mount configuration
├─ docs/screenshots/     real UI screenshots
├─ locale/               Chinese and English display strings
├─ lib/                  plugin client and host implementation
└─ test/                 automated tests
```

# Bases

Bases shows realm files and their properties as database views with filters, formulas, tables, cards and lists.

## Decisions

- Bases behavior (evaluation, views, menus) lives in this repository and reaches Valley only through SDK APIs and IPC; never move plugin logic into the host's `src/shared` to fix a plugin.
- Bases follows Valley's design system. A verified reference application may guide workflows, file behavior and pointer/keyboard interactions, never the visual theme. Never name the reference application or any other note-taking product in code, comments, tests, fixtures, UI copy, reports, links or realm content. Screenshots of Bases in this workspace show Valley UI: inspect this plugin before asking which app it is.
- Search fields use Valley's shared search styling: one 1px solid outer border and at least a 3px corner radius, including the icon; the inner input has no border, outline or shadow in any focus state.
- In Dark, standalone `.base` files use the black toolbar surface; Bases embedded in Markdown keep the contrasting toolbar background.
- Source editing uses the same Monaco editor as ordinary code files (YAML highlighting, shared typography, line numbers, editor settings), never the SDK's plain CodeMirror widget.
- View mode is the default footer detail; verify that Reset to defaults and the active development footer both show the selector.
- Footer or source-editor changes are finished only in the running development app: refresh the core release, confirm the installed package matches the built runtime, reload Bases, and verify the footer selector and the configured edit shortcut. A source build alone is incomplete.
- Clean room (10 Dec): never open, read, decompile or copy the reference application's or any add-on's source, styles or assets. Implement from observed behaviour, written files and the public file format only; every line of code, CSS, icon and copy is Valley's own.
- Measuring and benchmark loops (limits probes, frame-time samplers, watchers) are stopped only by their exact pid, checked against the run folder right before the kill; never `pkill -f` or `killall` (11 Dec).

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
- Commands, views, the route, the bookmark, footer details, the Filters segment, New Tab, the file tree entry and the `base` code block are declared in `config.json`; the source exports their handlers and registers none. After a change of the schema of a `file.*` command, compare `bindings` in `src/backend/workflow.ts` (30 Dec).
- An action of a view that reads or changes a note declares `note` (`BaseViewAction` in `src/viewActions.ts`), and its command gets the note's path in `note`: Guards judge only the files a command's input names. An action that changes a note runs through `view-note-action`, never `view-action` (30 Dec).
- What an inspection or a read answers names no note the caller did not name: state that only the revision follows goes into `unseen`, not `state`, and `cell-inspect` answers formula and file columns to a person only. Known and still open: `copy-table`, `results-copy`, `results-copy-markdown`, `results-export-csv` and `map-copy-coordinates` put values of listed notes on the clipboard or into a CSV without naming those notes, so a caller that may run them and may paste into a file can read a blocked note (30 Dec).
- An editor of a value remembers the value it opened with. Left untouched it writes nothing; typed text is refused when the note holds a newer value; a menu field saves only what was typed (`useField` in `src/menus.tsx`). `tests/newerValue.test.tsx` holds this (30 Dec).
- A view that leaves saves first and unregisters its editor only when that save has answered (`attachEditor` in `src/store.ts`); a property a person has typed is written also when the view closes meanwhile, a command's is not (`src/propertyMutations.ts`). The provider's `discard` drops the draft and the open text, and nothing discarded is saved on leaving. `tests/lastSave.test.tsx` holds this (30 Dec).
- A revision is the short `base-view:…` name, never what an inspection says: Valley refuses a revision above 8 KB (30 Dec).
- Showing a base (`restore` in `src/editorViews.ts`, the route `base`) changes no file and does not open the file when Valley opens it itself. A published value stays under 64 KB: lists and long texts are cut (30 Dec).

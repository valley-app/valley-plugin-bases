# Bases

Database views of realm files and their properties, with filters, formulas, tables, cards, lists, maps, kanban boards and calendars.

This repository owns the plugin’s interface, behavior, dependencies, schemas, tests, translations, and compiled releases. It uses Valley manifest API 5 and the injected SDK 6.

Valley ships this core plugin as a verified release artifact in its application resources and copies that exact package into the realm's `.valley/plugins/packages/core/bases/` when the realm opens, replacing the copy whenever the bundled release differs; never edit that copy by hand. Core and external installations run with the same sandbox, permissions, and SDK/IPC contract. Ordinary realm documents and saved plugin data (`.valley/plugins/data/bases/`) keep their existing locations.

## Package

- `manifest.json`: readable English identity, version, and paired `author` / `authorUrl` arrays.
- `config.json`: runtime entry points, permissions, contributions, and storage declarations.
- `src/`: plugin interface.
- `locales/`: English, German, Spanish, French, and Simplified Chinese catalogs.
- `tests/`: package-owned checks using the portable SDK testkit.
- `runtime/`: compiled installation artifact, including the package’s locale catalogs.
- `vendor/`: pinned SDK, testkit, and build-tool archives for independent development.

The package’s `manifest.name` and `manifest.description` catalog entries translate its identity, including while disabled. Missing translations fall back to this package’s English catalog. A plugin never falls back to Valley’s catalog or another plugin’s catalog.

## Views

Each entry under `views:` in a `.base` file (or a ```` ```base ```` block in a note) is one named view. `type` selects the layout; the keys below are read and written by the view's options menu. Unknown keys are kept as written.

| `type` | Layout | View keys |
| --- | --- | --- |
| `table` | Rows and columns | `columnSize`, `rowHeight`, `summaries` |
| `cards` | Card grid | `cardSize`, `image`, `imageFit`, `imageAspectRatio` |
| `list` | Bulleted or numbered list | `markers`, `separator`, `indentProperties` |
| `map` | Markers from coordinates | `coordinates`, `markerIcon`, `markerColor`, `center`, `defaultZoom`, `minZoom`, `maxZoom`, `mapHeight` |
| `kanban` | One column per `groupBy` value | `groupOrder`, `columnWidth`, `image`, `imageFit`, `imageAspectRatio` |
| `calendar` | Month, week or day calendar | `startDate`, `endDate`, `weekStartDay` (`monday` or `sunday`) |

### Kanban

Columns come from `groupBy`. `groupOrder` lists column values in their saved order; listed values stay visible as empty columns, and values that are not listed follow in the group sort, with the empty value last. Dragging a card into another column writes that column's value into the card note's property (undoable); dragging a column header saves the new `groupOrder`. Each column's **New** button creates a note with that column's value. Cards show the properties in `order`, with `—` for an empty value. Card drags are offered only when the column property is a note property. Without `groupBy` the board asks for a property to group by.

### Calendar

Each note appears on the day of its `startDate` property (`note.start`, a formula, or `file.ctime`/`file.mtime`). With `endDate` a note spans every day up to and including a date-only end; a date and time end closes a timed event. A timed note without an end lasts one hour. The toolbar steps through months, weeks or days, returns to today and switches between month, week and day; the chosen mode is kept while the realm stays open. Month view stacks spans across days and folds the rest of a busy day into **+n more**. Week and day views show an all-day row above an hourly grid with overlapping events side by side and a line for the current time.

Dragging an event to another day (or to a time in week and day view, snapped to 15 minutes) writes the new start and moves the end by the same amount, keeping each value's date-only or date-time form, in one undoable edit. Dragging an event's trailing edge changes only `endDate`. Clicking an event opens its note, with Cmd or Ctrl in a new tab; clicking an empty day creates a note dated that day, and an empty time slot a note with that start and a one-hour end. Dates computed by a formula are shown but not dragged. `weekStartDay` sets the first column. Without `startDate` the view asks for a date property.

Every layout works the same in a `.base` tab, in an embed (`![[Tasks.base]]`, `![[Tasks.base#Board]]`) and in a ```` ```base ```` block, whose edits are written back into the block. An embed takes a size after a pipe: `![[Tasks.base#Board|400]]` makes it 400 pixels tall and `![[Tasks.base|600x300]]` 600 wide and 300 tall (heights from 120 to 4000 pixels); without a size an embed grows with its content up to 600 pixels.

### Large bases

Table, list and cards views with more than 200 rows mount only the rows near the visible area, plus a margin above and below; spacers keep the full scroll height, so scrolling and the scrollbar behave as if every row were there. The window follows whatever scrolls the view: its own scroller in a `.base` tab or embed, and also the note around an embed or a ```` ```base ```` block. Summaries, search, sorting and grouping still use every row. The focused cell and a cell being edited stay mounted when they scroll out of view, and arrow keys or a focus request bring a row that is not mounted into view. Cards are windowed by whole rows of cards, with the column count taken from the view width.

### Formula editor

A formula property is edited in its property options. While typing, the editor suggests matching properties (`price`, `file.name`, `formula.total`) and functions with their parameters; after a dot it suggests methods, and after `note.`, `file.` or `formula.` the properties of that kind. Arrow keys move through the suggestions, Enter or Tab inserts one (functions with their parentheses), Escape closes the list. Inside a call the editor shows the function's signature with the current parameter highlighted and a short description. A formula that cannot be read, or that calls an unknown function, is marked with the reason. The formula is saved when the field loses focus.

## Development and releases

Use Node 24.19.0 and npm 11.17.0. From this repository, run:

```sh
npm ci
npm run check
```

The check validates types and package boundaries, runs the package tests, and rebuilds `runtime/`. It requires no Valley source checkout. Keep the rebuilt runtime, locale files, dependency lock, and vendored tools with each release. Increment the package and manifest versions together.

Valley release maintainers explicitly import the compiled artifact into the application’s `plugins.lock.json`; building Valley does not build or read this repository. All privileged work uses declared SDK capabilities, authenticated IPC, and explicit grants. Disabling or unloading the plugin releases its subscriptions and resources.

## Workflow integration

The backend explicitly registers its supported blocks through `registerWorkflowContribution`. Workflow calls the owning operations with their original authentication, cancellation, grants, revisions, and receipts. The catalogue publishes Draft-07 parameter and port contracts; credential administration and approval bypasses are excluded. Workflow availability is configured separately in Workflow → Plugins. Existing account, connection, and profile settings remain owned by this plugin.

Base file operations return one document or revision receipt, with no declared collection. Serialized document content is not parsed into rows automatically.

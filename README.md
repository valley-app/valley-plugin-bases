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

### Kanban

Columns come from `groupBy`. `groupOrder` lists column values in their saved order; listed values stay visible as empty columns, and values that are not listed follow in the group sort, with the empty value last. Dragging a card into another column writes that column's value into the card note's property (undoable); dragging a column header saves the new `groupOrder`. Each column's **New** button creates a note with that column's value. Cards show the properties in `order`, with `—` for an empty value. Card drags are offered only when the column property is a note property. Without `groupBy` the board asks for a property to group by.

Every layout works the same in a `.base` tab, in an embed (`![[Tasks.base]]`, `![[Tasks.base#Board]]`) and in a ```` ```base ```` block, whose edits are written back into the block.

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

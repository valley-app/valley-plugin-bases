<p align="center">
  <img src="gallery/icon.svg" width="80" height="80" alt="">
</p>

<h1 align="center">Bases</h1>

<p align="center">
  Turn notes and their properties into live tables, card galleries, boards and calendars, with filters, formulas and summaries, saved as plain files in your realm.
</p>

<p align="center">
  <a href="https://github.com/valley-app"><img src="https://img.shields.io/badge/Valley-core%20plugin-4163e4" alt="Valley core plugin"></a>
  <a href="manifest.json"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fvalley-app%2Fvalley-plugin-bases%2Fmain%2Fmanifest.json&query=%24.version&label=version&color=4163e4" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/valley-app/valley-plugin-bases?color=4163e4" alt="License"></a>
</p>

<p align="center">
  <a href="https://github.com/valley-app"><img src="https://github.com/valley-app.png?size=56" width="28" height="28" alt="" align="center"></a>&nbsp;
  A plugin for <a href="https://github.com/valley-app">Valley</a> by <a href="https://github.com/valley-app">valley</a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="gallery/dark/cards.png">
  <img src="gallery/light/cards.png" alt="A studio's projects as cards with cover images, client, discipline and status">
</picture>

## Your notes as a database

A base is a `.base` file that lists the notes you choose: everything in a folder, everything with a tag, or any rule you build in **Filter**. Any property in the notes' frontmatter can be a column you sort, group, filter by and edit in place.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="gallery/dark/table.png">
  <img src="gallery/light/table.png" alt="Tasks grouped by project, with summed hours per group and a progress formula">
</picture>

**Group** splits the rows by any property, and **Summarize…** on a column header adds a sum, average, count or another summary under each group and the whole table. Formulas compute new columns from the others, such as hours logged against the estimate as a percentage, and the formula editor suggests properties and functions as you type.

## Boards and calendars

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="gallery/dark/board.png">
  <img src="gallery/light/board.png" alt="The same tasks on a kanban board with one column per status">
</picture>

One base can hold several views of the same notes. A board shows one column per value of a property: drag a card to another column and its note's property changes with it. Each column's **New** button creates a note that already has that value.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="gallery/dark/calendar.png">
  <img src="gallery/light/calendar.png" alt="A month calendar of planned journal posts, placed by their date property">
</picture>

A calendar places each note on the day of a date property, across several days when it has an end date. Switch between **Day**, **Week**, **Month** and **Year**, drag an event to move its dates, or click an empty day to create a note dated that day. Notes with coordinates can also be shown as pins on a map.

## Inside your notes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="gallery/dark/embed.png">
  <img src="gallery/light/embed.png" alt="A project note with a live task table and a list of posts embedded from two bases">
</picture>

Embed any view in a note with `![[Tasks.base#Release 2.0]]`, or write a base straight into a note as a `base` code block. Embedded views stay live: edit a cell, tick a checkbox or add a row without leaving the note.

## Your data

- **Plain files.** A base is a short YAML file in your realm that holds only the filters, formulas and views. The rows are your notes, and every edit in a base is written to the note's frontmatter.
- **Property types.** A type you choose under **Property type** applies in every base of the realm and is kept in Bases' own data folder as `property-types.json`; your notes are not changed.
- **Local.** Bases reads the realm's own index and makes no network requests, apart from loading map tiles from `tiles.openfreemap.org` when a map view is open.
- **Export.** **Copy to clipboard** pastes into a spreadsheet as columns, **Copy as Markdown** gives a Markdown table, and **Export CSV…** saves a `.csv` file to your download folder.

## Commands

| Command | Shortcut | What it does |
| --- | --- | --- |
| **Bases: Create new base** | — | Creates `Untitled.base` in the folder of the active note and opens it. Also under **New base** in a new tab and in the Files sidebar's right-click menu. |
| **Bases: Insert new base** | — | Puts a `base` code block with one table view at the cursor of the note you are editing. |
| **Bases: Change view** | — | Opens the view picker of the active base. |
| **Bases: Add view** | — | Adds a table view to the active base and switches to it. |
| **Bases: Add item** | — | Creates a note that matches the active view and opens it in a popover over the base. |
| **Bases: Copy table to clipboard** | — | Copies the visible rows of the active base as a Markdown table. |

## A base in a note

````markdown
```base
filters: file.inFolder("Studio/Tasks")
views:
  - type: table
    name: Open tasks
    filters: status != "Done"
    order: [file.name, owner, due]
    sort:
      - property: due
        direction: ASC
```
````

A `base` block holds the same YAML as a `.base` file and shows it in place; changes made in the view are written back into the block. Add a size after `base` (```` ```base 400 ```` or ```` ```base full ````) to set its height.

## Troubleshooting

- **"No base is active."** The commands that act on a base need one in focus: click into a base, an embed or a `base` block, then run the command again.
- **Filter turns red.** A filter expression cannot be evaluated, for example because of a typo or an unknown function. Its tooltip names the expression and the error; rows on which the filter fails are left out.
- **"View … not found."** An embed names a view the base does not have, often after a rename. The embed shows the first view until you fix the name after `#`.

---

## About this repository

Database views of realm files and their properties, with filters, formulas, tables, cards, lists, maps, kanban boards and calendars.

This repository owns the plugin’s interface, behavior, dependencies, schemas, tests, translations, and compiled releases. It uses plugin format 6 and asks for SDK 9.4 or newer, which Valley provides: the package carries no copy of it.

Valley ships this core plugin as a verified release artifact in its application resources and copies that exact package into the realm's `.valley/plugins/packages/core/valley.bases/` when the realm opens, replacing the copy whenever the bundled release differs; never edit that copy by hand. Core and external installations run with the same sandbox, permissions, and SDK/IPC contract. Ordinary realm documents keep their existing locations. Up to version 2.1.4 the plugin’s id was `bases`; Valley moves its data folder to the new id, `.valley/plugins/data/valley.bases/`.

## Installation

Bases is a core plugin: it ships with Valley and is on in every realm. You can turn it off under Settings → **Plugins**, but not remove it.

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

Each entry under `views:` in a `.base` file (or a ```` ```base ```` block in a note) is one named view. A base without views (an empty file or an empty ```` ```base ```` block included) shows one table named `View` of every visible file; the first change to it writes that view as `- type: table` with `name: View`. **Add view** in the view picker appends `- type: table` with `name: View` (`View 2`, `View 3`, … when taken), switches to it and opens its configuration; **Duplicate view** copies a view as `<name> 2` (then 3, …) and switches to the copy. Files whose name starts with a dot, and every file inside a folder whose name starts with a dot (such as `.archive`), are hidden: no base lists them, with or without filters. `type` selects the layout; the keys below are read and written by the view's options menu. Unknown keys are kept as written.

| `type` | Layout | View keys |
| --- | --- | --- |
| `table` | Rows and columns | `columnSize`, `rowHeight`, `summaries` |
| `cards` | Card grid | `cardSize`, `image`, `imageFit`, `imageAspectRatio` |
| `list` | Bulleted or numbered list | `markers`, `separator`, `indentProperties` |
| `map` | Markers from coordinates | `coordinates`, `markerIcon`, `markerColor`, `center`, `defaultZoom`, `minZoom`, `maxZoom`, `mapHeight` |
| `kanban` | One column per `groupBy` value | `groupOrder`, `columnWidth`, `image`, `imageFit`, `imageAspectRatio` |
| `calendar` | Day, week, month or year calendar | `startDate`, `endDate`, `weekStartDay` (`monday` … `sunday`) |

Without a `columnSize` entry a table column is as wide as its longest value or its header (icon, name and, on a sorted column, the sort arrow), up to 300 pixels; a header that fits in 300 pixels is never cut off at the automatic width. The widths are measured again once the interface font has loaded, so values measured with a fallback font are not cut off. A view with any other `type` shows a notice naming the type instead of a layout; its filters still apply and the toolbar still shows its result count.

### Map

Without `center` and `defaultZoom` the map frames every marker of the view. It frames them again when the rows change (the realm index finishes loading, a filter changes) until you move the map yourself, and a map laid out without room (a collapsed embed, a hidden tab) frames its markers once it gets room. A changed `center` or `defaultZoom` always applies.

The round buttons at the map's top right show every pin again (the crosshair, framing them as the first view did, after which new rows move the camera again), zoom in and out, and switch the map alone between its dark and light style (the moon on a dark map, the sun on a light one). The map follows the app's palette until you pick a style; the choice is kept for that view of that base in the plugin setting `mapThemes` (`{ "<base path>#<view name>": "dark" | "light" }`), the camera stays where it was, and picking the palette's own style again removes the entry. The view actions `map-fit`, `map-zoom-in`, `map-zoom-out` and `map-theme` (`dark` or `light`) do the same for automation.

### Kanban

Columns come from `groupBy`. `groupOrder` lists column values in their saved order; listed values stay visible as empty columns, and values that are not listed follow in the group sort, with the empty value last. Dragging a card into another column writes that column's value into the card note's property (undoable); dragging a column header saves the new `groupOrder`. Each column's **New** button creates a note with that column's value. Cards show the properties in `order`, with `—` for an empty value. Card drags are offered only when the column property is a note property. Without `groupBy` the board asks for a property to group by.

### Calendar

Each note appears on the day of its `startDate` property (`note.start`, a formula, or `file.ctime`/`file.mtime`). With `endDate` a note spans every day up to and including a date-only end; a date and time end closes a timed event. A timed note without an end lasts one hour. The calendar's own bar shows the period (month and year, the week's range, the day or the year), how many notes the view found, the **Day**, **Week**, **Month** and **Year** modes, and **Previous**, **Today** and **Next**; the chosen mode is kept while the realm stays open. As the calendar gets narrower the bar first drops the note count, then folds the modes into a dropdown, then shortens the title (**Dec 2026**, **Thu, Dec 10, 2026**; the full title stays in its tooltip). A horizontal two-finger swipe steps one period per gesture (month and year slide in from the side), and the left and right arrow keys step too while focus is in the calendar (or anywhere in a `.base` tab, but not in a text field). Year view shows the twelve months as small grids with today in red and a dot under every day an event touches; a month's name opens that month and a day opens it in day view. An event shows the view's `order` properties: the first text value is its title (the file name only when `file.name` comes first), the others follow it one per line; a title wraps to two lines before it is shortened, a checked checkbox shows as a box, and unchecked or empty values are left out. Month view always shows six weeks, so the start of the next month is visible; its rows grow with the events they show (the view scrolls when they do not fit), it stacks spans across days and folds everything below a week's third lane (multi-day bars count as lanes) into **+n more**, which has its own row under the events and lists every event of that day. Week and day views show an all-day row above an hourly grid with overlapping events side by side and a line for the current time.

Dragging an event to another day (or to a time in week and day view, snapped to 15 minutes) writes the new start and moves the end by the same amount, keeping each value's date-only or date-time form, in one undoable edit. Dragging an event's trailing edge changes only `endDate`. Clicking an event opens its note, with Cmd or Ctrl in a new tab; clicking an empty day creates a note dated that day, and an empty time slot a note with that start and a one-hour end. Dates computed by a formula are shown but not dragged. `weekStartDay` sets the first column of month and week view to any weekday (**Week starts on** in the view options). Right-clicking an event opens the same file actions as a table cell (see below), with **Change date…** after the open actions when the start is a note property: it opens Valley's date picker (date and time for a timed event) at the event, writes the picked start and moves the end by the same amount, like a drag. Without `startDate` the view asks for a date property.

Every layout works the same in a `.base` tab, in an embed (`![[Tasks.base]]`, `![[Tasks.base#Board]]`) and in a ```` ```base ```` block, whose edits are written back into the block. An embed takes a size after a pipe: `![[Tasks.base#Board|400]]` makes it 400 pixels tall and `![[Tasks.base|600x300]]` 600 wide and 300 tall (heights from 120 to 4000 pixels); without a size an embed grows with its content up to 600 pixels. The word `full` shows a view at its full height: `![[Tasks.base|full]]`, `![[Tasks.base#Board|full]]` or a block opened with ```` ```base full ```` lists every row with no scroller of its own, so the note scrolls through the whole base (a wide table still scrolls sideways, calendars and maps keep their own height, and a size beside `full` is ignored). A note embed needs a Valley version that lifts its 600-pixel cap for `full` (older versions keep the cap and scroll inside it), and a plugin view stops growing at 50 000 pixels, about 1 600 table rows. A block takes the same size words after `base` as an embed after its pipe (```` ```base 400 ````). When the base has no view of the embed's name, the embed says so, naming the missing view, and shows the first view until you pick another.

### Toolbar

The toolbar shows the view picker and the result count on the left, and **Sort**, **Group**, **Filter**, **Properties**, **Search** and **New** on the right. **Properties** lists the view's columns, the file properties, the formulas and the note properties set on at least one note the base's own filters keep; searching it finds every property in the realm, and a name that matches none adds a new column. **Group** chooses the property the rows are grouped by and its direction (`groupBy`), or removes the grouping; **Sort** holds only the sort rules. Sort, Group and Filter are highlighted while the view has sort rules, a grouping or filters. When a filter expression of the view or the base cannot be evaluated (a syntax error, an unknown function, a wrong argument), Filter turns red and its tooltip names the expression and the error; rows on which a filter fails do not match. An empty section shows one draft rule, *file links to …*, ready for a value; **Add filter** replaces it with a blank rule or adds one more. Both stay in the menu only: the base is written once the row has a property, a condition and a value (or a condition without one, such as *is empty*). Until then, and when a value is cleared or a new property has no value yet, the saved filters and the result count stay as they are; removing the last rule brings the draft back.

**New** creates `Untitled.md` (then `Untitled 1.md` and so on) in the base's folder, with the view's note properties and the values its filters require, and shows it in a popover over the base, which stays where it is. When the note does not match the filters of the base or the active view, the popover says it will not appear there; the notice follows renames and the index's view of the saved note. The popover's title field renames the note on Enter or when it loses focus; a name that is taken, contains a slash or colon, or starts with a dot is refused with a message under the field. Below it the note's body opens in Valley's Markdown editor: edits are saved shortly after typing stops, behind the unchanged frontmatter, and only while the file still matches the last save, so a change made elsewhere is never overwritten; the popover says so and stops saving. Text typed after that is kept: until you choose **Overwrite** (write it over the file as it is now, then save normally again) or **Discard my changes** (load the file's current body into the editor), Escape, a click outside and **Open in tab** leave the popover open, as they do while a title cannot be applied. Otherwise they save pending edits first; **Open in tab** then opens the note in the current tab. Kanban's column **New** and a click on an empty Calendar day or time slot open the same popover. View actions without a pointer open the new note in the tab as before.

A table, cards or list view without rows says so (or that the search hides every row) and offers **New note**, which opens the same popover. Read-only bases show the message without the action; board, calendar and map views keep their own empty layout.

### Commands

Besides **Bases: Create new base**, the command palette has four commands that act on the active base: the base you are working in, else the base open in the active tab, else the base you last clicked or focused (a standalone base, an embed or a `base` code block). Without one they say that no base is active.

- **Bases: Copy table to clipboard** copies the visible rows as a Markdown table, the same as Results → **Copy as Markdown**.
- Results → **Copy to clipboard** copies tab-separated text that pastes into a spreadsheet as columns: a header row of display names, then the stored values (`true`/`false`, dates and times as `2026-12-01T09:30:00`, tags as `#x, #y`, links as `[[Note]]`); a cell holding a tab, line break or quote is quoted. **Copy as Markdown** copies the shown values as a Markdown table.
- Results → **Export CSV…** writes the same stored values as comma-separated text to `<base name>.csv` in the download folder set in Valley's settings, and the base shows where the file was saved, with **Copy path**.
- **Bases: Change view** opens the view picker at the toolbar. When the base shows its source and has no toolbar, it switches to the next view instead.
- **Bases: Add view** adds a table view (named like the view picker's **Add view**) and switches to it.
- **Bases: Add item** runs **New** and opens the note's popover at the toolbar's **New** button.

- **Bases: Insert new base** puts a `base` code block with one table view named **View** at the cursor of the active note, replacing the selection, on lines of its own. It refuses when no Markdown note is being edited or the note is read-only.

Add view and Add item refuse a read-only base.

Scripts and agents act on an open `.base` tab through `valley.bases:view-inspect`, which lists the actions, their value schemas and the command that runs each one: `view-read`, `view-execute`, `view-action`, or `view-note-action` for the two that change a note (`cell-property-save`, `new-note`). An action that reads or changes a note needs that note's path in `note`; `cell-inspect` answers them that note's own properties, not formula and file columns. `file.read`, `file.create`, `file.write` and `file.patch` work on a `.base` file without opening it.

### Footer, Info and Filters

A `.base` tab offers these footer details (choose and order them with the footer's details dropdown): **Active view**, a dropdown that switches the tab's view; **Results**, the number of rows after the filters and the toolbar search; **Filters**, how many filter rules the base and the view have together; **Group by** and **Sort by**, the view's grouping and sort rules with their direction (hidden while the view has none); and **View mode**, which switches between the layout and the base's source. Active view, Results and View mode are shown by default. All of them follow every change at once. The sidebar's Info tab lists the same items as rows after the file's own details, with the Active view dropdown working there too.

The sidebar has a **Filters** tab for an open `.base`: the active view's picker and result count on top, then the filters of **All views** (the base's own `filters`) and of **This view**, each with its count and its full tree of nested *and*, *or* and *not* groups. The rules are edited as in the toolbar's Filter menu and written to the file. A base that is not open in a tab says so. For automation the tab's inspection lists the view, the result count and both filter trees as one line each.

### Table columns

Right-clicking a column header offers **Edit property…** (or **Edit formula…** on a formula column), **Property type** (on note properties), **Hide column**, **Summarize…**, **Group by this property** (not on per-file properties such as the name) and **Sort A → Z** / **Z → A**. **Edit property…** opens the property's options at the header: its display name, saved in the base as `properties.<id>.displayName`. **Edit formula…** opens the same options with the formula's name and expression, saved under `formulas`. **Property type** gives a note property one of the types Text, List, Number, Checkbox, Date or Date and time, or **Automatic** to follow its values again (see below).

Right-clicking a cell opens the actions of a file. On the name cell, or on a link to another note, they act on that file; on any other cell they act on the row's note and start with **Copy value**, which copies the value as the cell shows it. The file actions are **Open**, **Open in new tab**, **Open to the right** (a new pane beside the base), **Rename…** (a new name in the same folder, keeping the extension; links to the file are repaired), **Copy path**, **Open in default app**, **Reveal in Files**, the system's reveal action (**Reveal in Finder** on macOS) and **Delete file**, which asks first, moves the file to the trash and can be undone. Rename and delete are offered for text files only and stop without changing anything when the file changed on disk or is being edited.

Every row of these menus, and of the column header, summary, card, list, map pin and **+n more** menus, carries a glyph in the slot and size Valley's own menus use; the file actions show the same glyphs as the Files sidebar's menu. Pickers show each choice's glyph where it has one (a property's type, a view's layout, a sort direction), and the selection tick then moves to the end of the row; plain values such as weekdays, operators and calendar modes keep the tick in the glyph slot.

### Keyboard

Clicking a cell selects it and marks it with a ring in the accent colour; clicking an editable note property also starts editing it. The arrow keys move the selection between cells and rows, and Tab or Shift+Tab move to the next or previous cell, continuing on the next or previous row. Rows outside the rendered window are mounted and scrolled into view as the selection reaches them. Enter (or F2) starts editing the selected cell, and typing a character starts editing with that character in place of the value (on a date cell it opens the date picker). Enter saves and Escape cancels; either way the selection returns to the cell. Tab while editing saves and moves to the next cell. Enter or Space toggles a checkbox cell, and the arrow keys move on from a checkbox that has focus after a click. Typing `[[` in a text or list cell suggests realm files by name, title and path (exact names first, each with its folder); the arrow keys move through the list, Enter, Tab or a click inserts `[[name]]` (the path when two files share the name), and Escape closes the list without ending the edit. When two notes share a name, a link opens the one in the linking note's folder, otherwise the one with the shortest path; `[[folder/Name]]` names the folder. Cmd+C (Ctrl+C on Windows and Linux) copies the selected cell's value as it is shown.

### Values in cells

A property's type (its header icon, filter operators and the editor for empty cells) is the one chosen under **Property type**. Chosen types apply to the property in every base of the realm and are stored in Bases' own data folder as `property-types.json` (`{ "version": 1, "types": { "<property>": "number" } }`); notes are not changed, and Valley's Properties editor in notes does not read these types yet. Without a chosen type it follows its values: it is the type of its first value; a property that holds numbers in some notes and text in others is typed as text. A formula column is typed by what it evaluates to in the base's rows (numbers, dates, true/false, lists or text; mixed results count as text), so its filter rows offer that type's operators. Each cell still shows its own value in its own form; a list or object in a property whose type holds a single value (text, number, checkbox, date) is shown in the warning colour, with a tooltip, in tables, cards and lists.

Text properties show wikilinks and web links as links, and recognize email addresses, phone numbers and dates written in the realm's date format as smart links (as set under Link actions). A machine timestamp such as `2026-05-14` or `2026-05-14T08:30:00` in a text property stays plain text. A property is a date and time when its first value is written `2026-05-14T08:30`, with or without seconds, fractions and an offset (`2026-12-20T13:05:00+01:00` is shown and edited in local time); a value with a space instead of the `T` counts as text, and a text column shows every text value as written. Dates are shown with four-digit years, and years below 100 stay as written: `0001-01-01` is the first of January of year 1, never 1901.

On cards and kanban cards an empty value (a missing property, empty text or an empty list) shows as a muted dash, so every card keeps the same rows.

Date and date and time cells show a calendar icon in front of the value. Clicking a date or date and time cell opens Valley's date picker at the cell. Picking a day, **Today**, **Now** or a time writes `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` into the note; a new day keeps the cell's time of day. **Clear** empties the property, and Escape or a click outside leaves it unchanged. The picker stays up while focus is in it and closes when the edit moves to another cell.

### Large bases

Table, list and cards views with more than 200 rows, and tables with more than 6,000 cells (for example 200 rows of 150 columns), mount only the rows near the visible area, plus a margin above and below; spacers keep the full scroll height, so scrolling and the scrollbar behave as if every row were there. The window follows whatever scrolls the view: its own scroller in a `.base` tab or embed, and also the note around an embed or a ```` ```base ```` block. Summaries, search, sorting and grouping still use every row. The focused cell and a cell being edited stay mounted when they scroll out of view, and arrow keys or a focus request bring a row that is not mounted into view. Cards are windowed by whole rows of cards, with the column count taken from the view width.

A row's cells are worked out when the row is first shown or searched. In a realm with more than 5 000 index entries a base is evaluated in short slices between tasks, so the window keeps answering: the base shows its loading state until the first result is ready, follows index changes in the background, and while a change to the base source or its view is worked out it keeps showing the previous result, read-only. Automatic column widths in a table are measured from its first 1 000 rows.

### Formula editor

`file.links` lists every link of a note in order: the frontmatter links first, then the links in the body and the embeds, keeping a target each time it is linked again. `file.backlinks` counts each linking note once.

Frontmatter values the index cannot carry as they are arrive with an optional `frontmatterCodec` on the index entry: `numbers` lists the key paths (`['yinf']`, `['list', 2]`) of non-finite numbers sent as their text, and Bases turns those values back into `Infinity`, `-Infinity` and `NaN`, shown as `∞`, `-∞` and `NaN` (`yinf + 1` is `∞`); `truncated` lists the paths of lists the host shortened with their original `length`, so the cell shows the kept items followed by *… list truncated at N of M*, `list.length` is M, and such a list cannot be edited in the cell. Without the marker values are used as sent.

A formula property is edited in its property options. While typing, the editor suggests matching properties (`price`, `file.name`, `formula.total`) and functions with their parameters; after a dot it suggests methods, and after `note.`, `file.` or `formula.` the properties of that kind. Arrow keys move through the suggestions, Enter or Tab inserts one (functions with their parentheses), Escape closes the list. Inside a call the editor shows the function's signature with the current parameter highlighted and a short description. Under the field a line reads *Valid formula* while the formula can be read and calls only known functions; otherwise it names the problem. An existing formula is saved when the field loses focus. **Add formula** in the Properties menu opens the same page for a new formula (named `Untitled`, `Untitled 2`, …) and writes nothing while it is open: when the page is left or the menu closes, the formula is added to the base with its name and display name and shown as a column, and a page closed with an empty formula adds nothing.

## Formula functions

Methods are called on a value (`price.round(2)`, `tags.unique()`), globals on their own (`today()`, `range(0, 5)`). Rules that hold for every function below: a method on an empty value returns empty, and so does any call whose required argument is empty; a wrong argument type or count is an error such as `Type error in "pow", parameter "exponent". Expected Number, given String.`; an invalid value is an error `Invalid argument in "<name>": expected …, given ….` shown in the cell. Math functions never yield NaN or ∞ silently: results that are not real or too large are errors. The arithmetic operators keep infinities and show them with their sign (`1 / 0` is `∞`, `-1 / 0` is `-∞`, `0 / 0` is `NaN`). Lists and padded texts a function builds are capped at 100 000 items and 10 000 characters; `repeat` truncates a fractional count toward zero (`"ab".repeat(2.7)` is `abab`) and builds the full text up to 1 000 000 characters; a longer result or a negative, NaN or infinite count is an error. The formula editor shows every function with its signature and a one-line description in the interface language.

Limits: chains of any length (`1 + 1 + …` with tens of thousands of terms) evaluate without running out of stack; brackets, calls and signs nest up to 1500 deep (a thousand nested `if`s evaluate); deeper nesting is the error `Expression is nested too deeply`, never a crash. `formula.x` for a formula the base does not define shows `Cannot find formula "x"`. A formula that refers to itself, directly or through other formulas, shows `Circular reference in formula "name"`, and every formula that uses a failing formula shows the same error. An invalid regular expression is an error in the cell and in the formula editor. A pattern that repeats a group that already repeats (`(a+)+`, `(x*)*`) can take exponential time on a near match in a backtracking matcher, so `matches`, `replace` and `split` run such a pattern on a linear-time matcher with the same results (`/(a+)+$/.matches("aaaaaaaaaaaaaaaaaaaaaaaaaaaa!")` is `false` in well under a millisecond); only such a pattern that also needs a back-reference, a lookaround, the `y` or `v` flag or a very large count is an error. Some syntax errors are named in the cell too: an unclosed regular expression or invalid flags (`/a/z`), an invalid `\u` escape, a number such as `0x10`, the unsupported operators `**` (use `pow()`), `===` and `!==` (use `==` and `!=`), and nesting beyond the limit. Any other formula that cannot be read leaves its cell empty and is marked in the formula editor.

Texts are written in double or single quotes. Inside them `\n`, `\r` and `\t` are a line break, carriage return and tab, `\uXXXX` (four hexadecimal digits) and `\u{X}` (one to six) are Unicode characters (`"\u00fc"` is `ü`), and a backslash before any other character keeps that character.

Besides the functions below, the language keeps `if`, `date`, `duration`, `now`, `today`, `number`, `list`, `link`, `file`, `image`, `icon`, `html`, `escapeHTML`, `min`, `max`, `random`; `contains*`, `startsWith`, `endsWith`, `lower`, `title`, `trim`, `replace`, `split`, `slice`, `repeat`, `reverse` on text; `map`, `filter`, `reduce`, `join`, `unique`, `earliest`, `latest`, `sum`, `mean`, `median`, `stddev` on lists; `format`, `date`, `time`, `relative` on dates (see Dates); `abs`, `ceil`, `floor`, `toFixed` on numbers; and the file, link, object, tag and regular-expression methods.

### Math

| Signature | Returns | Edge behaviour |
| --- | --- | --- |
| `n.pow(exponent)` | `n` to the power | `0` to a negative power, a negative base with a fractional exponent and overflow are errors |
| `n.sqrt()`, `n.cbrt()` | square and cube root | `sqrt` of a negative number is an error |
| `n.exp()`, `n.ln()`, `n.log10()`, `n.log(base)` | exponential and logarithms | input ≤ 0, base ≤ 0 or 1, overflow are errors |
| `n.sin()` `cos` `tan` `asin` `acos` `atan`, `atan2(y, x)` | trigonometry in radians | `asin`/`acos` outside −1…1 are errors |
| `pi()`, `e()` | the constants | |
| `n.clamp(min, max)` | `n` limited to `min…max` | `min` > `max` is an error |
| `n.sign()` | −1, 0 or 1 | −0 becomes 0 |
| `n.mod(divisor)` | remainder with the sign of the divisor (`(-7).mod(3)` = 2) | divisor 0 is an error; `%` keeps the dividend's sign |
| `n.gcd(m)`, `n.lcm(m)`, `gcd(a, …)`, `lcm(a, …)` | greatest common divisor, least common multiple | non-integers, values beyond ±2⁵³ and an inexact result are errors |
| `n.round(digits?)` | half-up rounding at a decimal position, decimal-safe (`2.675` → 2.68); negative digits round to tens, hundreds, … | non-integer digits are an error; halves round up (`-2.5` → −2) |
| `n.precision(digits)`, `n.toPrecision(digits)` | a number rounded to 1–100 significant digits | other digit counts are errors |

Any of these on ∞ or NaN (for example `(1 / 0).sqrt()`) is an error.

### Statistics

List methods read the numbers in the list and skip everything else; an empty list, or one without numbers, gives empty. New statistics round away binary noise at 15 significant digits (`[0.1, 0.2].quantile(0.5)` = 0.15).

| Signature | Returns | Edge behaviour |
| --- | --- | --- |
| `l.sum()`, `l.product()`, `l.min()`, `l.max()` | sum, product, smallest, largest | `product` overflow is an error |
| `l.mean()` | the sum divided by the number of items (empty items count) | unchanged |
| `l.median()`, `l.mode()` | middle number; most frequent non-empty value of any type | `mode` ties go to the value seen first |
| `l.range()` | largest − smallest number; for dates only, the span as a duration | |
| `l.variance()`, `l.stddev()` | population variance and standard deviation | |
| `l.sampleVariance()`, `l.sampleStddev()` | sample (n − 1) variance and standard deviation | fewer than two numbers give empty |
| `l.percentile(p)`, `l.quantile(q)` | linear interpolation between closest ranks, `p` 0–100, `q` 0–1 | values outside the range are errors |
| `l.countDistinct()` | number of different non-empty values | |
| `l.countWhere(condition)` | number of items where the condition (with `value`, `index`) is true | an item whose condition fails counts as false, as in `filter` |
| `l.cumsum()` | running totals, one per item | non-numbers carry the total |

**Average** counts only the column's numbers (texts, checkboxes and empty cells are left out), and **Stddev**, **Variance** and the list methods `stddev`, `sampleStddev`, `variance` and `mean` scale huge values so a finite result never shows as ∞. Table summaries add **Variance**, **25th / 75th / 90th percentile** (`P25`, `P75`, `P90`) for number columns and **Count distinct** (`CountDistinct`) and **Mode** for every column, next to the existing Average, Min, Max, Sum, Range, Median, Stddev, Earliest, Latest, Checked, Unchecked, Empty, Filled and Unique.

### Lists

| Signature | Returns | Edge behaviour |
| --- | --- | --- |
| `l.sort(direction?)` | sorted list; `"asc"` (default) or `"desc"` | another direction is an error |
| `l.sortBy(expression, direction?)` | list sorted by a key computed with `value` and `index`, stable | empty keys stay last in both directions |
| `l.flat(depth?)` | nested lists inlined, all levels or `depth` levels | depth must be a whole number ≥ 0; more than 100 000 items is an error |
| `l.zip(other)` | pairs `[a, b]`, as long as the shorter list | |
| `l.chunk(size)` | lists of `size` items, the last may be shorter | size must be a whole number ≥ 1 |
| `range(start, end, step?)` | numbers from `start` up to `end` (excluded); step 1 or −1 by default | step 0, ∞ and more than 100 000 items are errors |
| `l.first()`, `l.last()` | first or last item | empty for an empty list |
| `l.count()` | number of items, empty ones included | |
| `l.indexOf(value)` | position of the first equal item (`==`), or −1 | |
| `l.compact()` | list without empty values, empty texts, empty lists and empty objects | keeps `0` and `false` |

### Text

| Signature | Returns | Edge behaviour |
| --- | --- | --- |
| `s.padStart(length, fill?)`, `s.padEnd(length, fill?)` | text filled with spaces or `fill` to `length` characters | length 0–10 000; counts user-perceived characters, never splits one |
| `s.truncate(length, suffix?)` | text cut to `length` characters, ending in `…` or `suffix` | a suffix longer than `length` is dropped; never splits a character |
| `s.upper()` | the text in uppercase (`"Grüße".upper()` → `GRÜSSE`) | |
| `s.titleCase()` | every word capitalised, also after hyphens; spacing kept | `title()` is unchanged |
| `s.slugify()` | lowercase slug, Latin diacritics removed, `ß` → `ss`, other scripts kept (`"Grüße Welt"` → `grusse-welt`) | text without letters or digits gives `""` |
| `s.words()` | the words as a list, by Unicode word segmentation | |

### Dates

A date either has a time (`2026-05-14T08:30`) or is a whole day (`2026-05-14`). Both sort, compare and group on one time line: a whole day counts as its midnight, sorts before a time at that midnight, and stays its own group. A list's `earliest()` and `latest()` return the date as it is, so the earliest of two whole days is a whole day. Times are local to the realm's computer unless a formula names a time zone; `today()` is the current day and `now()` the current instant, the same in every row of one evaluation.

**Reading dates.** `date(text)` reads, and a date property accepts, these shapes; anything else is an error that names the text and the shapes, never a silent blank or a rolled-over day:

| Text | Date |
| --- | --- |
| `2026-05-14`, `2026-5-4`, `20260514` | a whole day |
| `2026-05-14T08:30`, `2026-05-14 08:30:15.250`, `202605140830` | a time on that day |
| `2026-05-14T08:30:00Z`, `…+09:00`, `…+0200`, `…-05` | an instant given with its offset, shown in local time |
| `2026-W20-4`, `2026W204`, `2026-W20` | ISO week date (Monday when the day is missing) |
| `2026-134` | ISO ordinal date, day 134 of 2026 |
| `14.05.2026`, `4. 5. 2026 18:45` | day.month.year |
| `2026/05/14`, `14/05/2026`, `05/14/2026` | slashes; when day and month could swap (`03/04/2026`) the error asks for ISO or a pattern |
| `May 14, 2026`, `14 May 2026`, `Thursday, May 14, 2026 8:30 pm`, `14th of May 2026`, `May 2026` | month names in English or the app language (`14. Mai 2026`), with an optional weekday, time and am/pm |
| `today`, `tomorrow`, `yesterday`, `now` | relative to the evaluation |

`date("2026-02-30")`, `date("2026-13-01")` and `date("2026-05-14T25:00")` are the error `Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-02-30".`; a date property holding such text stays text. `date("")` is empty. A result beyond the representable range (about ±275 000 years) is the error `Invalid date: the result is out of range.`; no cell ever shows an invalid date as digits.

| Signature | Returns | Example → result |
| --- | --- | --- |
| `date(text, pattern?)` | the text read as a date, in the shapes above or exactly in `pattern` (format tokens below) | `date("14/05/2026", "DD/MM/YYYY")` → `2026-05-14`; `date("1778740200", "X")` → `2026-05-14T08:30` |
| `date(number)` | the date `number` milliseconds after 1970-01-01 UTC | `date(0)` → `1970-01-01T01:00` in Zurich |
| `today()`, `now()` | the current day; the current date and time | |
| `d.date()` | the day without its time | `date("2026-05-14T08:30").date()` → `2026-05-14` |
| `d.time(timeZone?)` | the time of day as `HH:mm:ss`, optionally in another zone | `date("2026-05-14T08:30").time("Asia/Tokyo")` → `15:30:00` |
| `d.format(pattern?, language?, timeZone?)` | text in `pattern`; without one as the cell shows the date (the realm's date and time format); `""` gives ISO 8601 with the offset | `d.format("dddd, D MMMM", "de")` → `Donnerstag, 14 Mai` |
| `d.relative(language?)` | text relative to now in the app language: words for nearby days and seconds, then elapsed hours, days, weeks, months and years | `tomorrow`, `in 10 days`, `2 weeks ago`, `vor 3 Stunden` |
| `d.year`, `d.month`, `d.day`, `d.hour`, `d.minute`, `d.second`, `d.millisecond` | the parts of the date (month 1–12) | |
| `d.quarter`, `d.week`, `d.weekYear`, `d.weekday`, `d.dayOfYear`, `d.daysInMonth` | quarter 1–4, ISO week and its year, ISO weekday 1 (Monday) – 7 (Sunday), day of the year, days in the month | `date("2026-12-31").week` → `53`; `date("2028-02-10").daysInMonth` → `29` |
| `d.weekOfYear()`, `d.isoWeekYear()` | ISO 8601 week and its year (weeks start on Monday) | `date("2027-01-01").isoWeekYear()` → `2026` |
| `d.startOf(unit)`, `d.endOf(unit)` | first or last moment of the `year`, `quarter`, `month`, `week`, `day`, `hour`, `minute` or `second` | a date without time stays date-only for day and longer units |
| `d.isBefore(other, unit?)`, `d.isAfter(other, unit?)` | whether `d` is earlier or later, optionally compared by `year`, `quarter`, `month`, `week`, `day`, `hour`, `minute` or `second` | `date("2026-05-14T07:00").isBefore(date("2026-05-14T08:30"), "day")` → `false` |
| `d.isSame(other, unit?)` | same instant (a whole day is its midnight), or same unit | `date("2026-05-11").isSame(date("2026-05-17"), "week")` → `true` |
| `d.isBetween(start, end, unit?)` | whether `d` lies between both ends, ends included, in either order | an unknown unit is an error naming the units |
| `d.isToday()`, `d.isPast()`, `d.isFuture()` | compared with now; a whole day is past only from the next day and future from tomorrow | `today().isPast()` → `false` |
| `d.isWeekend()` | Saturday or Sunday | |
| `d.isBusinessDay(holidays?)` | Monday to Friday and not in `holidays` | |
| `d.businessDaysUntil(other, holidays?)` | Monday–Friday days from the earlier date (included) to the later one (excluded), without the listed holidays; negative when `other` is earlier | `date("2026-12-21").businessDaysUntil(date("2027-01-04"), ["2026-12-24", "2026-12-25", "2026-12-31", "2027-01-01"])` → `6` |
| `d.addBusinessDays(n, holidays?)` | date moved by `n` weekdays, each listed holiday on the way adding one more; a weekend start counts from the next (or previous) weekday, and a result on a holiday moves on to the next business day | `n` must be a whole number up to ±1 000 000; a holiday that is not a date is an error naming it |
| `d.age()` | whole years from `d` until today | negative for a future date |
| `d.diff(other, unit?)` | whole `years`, `months`, `weeks`, `days` (default), `hours`, `minutes` or `seconds` of `d − other`, truncated towards zero | months and years follow the calendar (Jan 31 → Feb 28 is one month); another unit is an error |
| `d.until(other)` | the duration from `d` to `other`, the same as `other - d` | `date("2026-05-14").until(date("2027-07-20"))` → `1 year 2 months 6 days` |

`holidays` is a list of dates or date texts (`["2026-12-25", date("2026-12-26")]`); duplicates count once and their times are ignored.

**Format tokens** for `format` and patterns: `YYYY` `YY` year, `Q` `Qo` quarter, `M` `MM` `Mo` `MMM` `MMMM` month, `D` `DD` `Do` day, `DDD` `DDDD` `DDDo` day of the year, `d` `do` `dd` `ddd` `dddd` weekday (`d` 0 = Sunday), `E` ISO weekday (1 = Monday), `e` 0 = Monday, `W` `WW` `Wo` `GGGG` `GG` ISO week and its year (`w` `ww` `wo` `gggg` `gg` the same), `H` `HH` `h` `hh` `k` `kk` hour (24, 12, 1–24), `m` `mm` minute, `s` `ss` second, `S` `SS` `SSS` fractions, `A` `a` AM/PM, `Z` `ZZ` offset (`+02:00`, `+0200`), `X` `x` Unix seconds and milliseconds, `L` `LL` `LLL` `LLLL` `l` `ll` `lll` `llll` the language's own date formats. Text in `[brackets]` is kept as written. Names, ordinals and `L` formats follow `language` or the app language (`"de"`, `"fr-CH"`, `"zh-CN"`); `timeZone` is an IANA zone such as `"Asia/Tokyo"` or `"UTC"`. An unknown language or zone is an error that names it.

**Durations.** `"2d"`, `"3h 30m"`, `"2 weeks and 3 days"`, `"1y2M"`, `"1.5d"`, `"1,5 h"`, `"1:30"` (hours and minutes, `"1:30:15.5"` with seconds), ISO 8601 `"P1Y2M3DT4H5M6S"` and `"P2W"` are durations; a leading minus negates the whole text (`"-1d 2h"`). Units: `y`/`year(s)`, `M`/`month(s)`, `w`/`week(s)`, `d`/`day(s)`, `h`/`hr(s)`/`hour(s)`, `m`/`min(s)`/`minute(s)`, `s`/`sec(s)`/`second(s)`, `ms`/`millisecond(s)`; `M` is months and `m` minutes. Text that is not a duration is an error: `date + "1 fortnight"` says `Invalid duration "1 fortnight" after "+": …`, and so does `duration("abc")`; to join a date and text, start with the text (`"Due " + date`) or use `.toString()`.

Adding a duration works on the calendar for years, months, weeks and days and on the clock for hours and smaller units:

- Month and year steps keep the day of the month where it exists and otherwise land on the month's last day: `date("2026-01-31") + "1M"` is `2026-02-28`, `+ "1M" + "1M"` is `2026-03-28`, `date("2028-02-29") + "1y"` is `2029-02-28` and `- "1y"` is `2027-02-28`.
- A day keeps the clock time across a daylight-saving change, 24 hours are 24 real hours: in Zurich `date("2026-03-28T12:00") + "1d"` is `2026-03-29T12:00` and `+ "24h"` is `2026-03-29T13:00`; on 25 October `+ "24h"` gives `11:00`.
- Fractions spill into the next unit: `+ "1.5d"` adds one day and 12 hours.
- A date plus a duration with a time part becomes a date with time; a date minus date text (`d - "2026-05-01"`) is their difference.

`date − date` is a duration that reads in calendar terms and keeps its two ends: `date("2026-12-24") - date("2026-05-14")` shows `7 months 10 days`, `date("2026-12-21T08:40:00+09:00") - date("2026-12-20T13:05:00+01:00")` shows `11 hours 35 minutes`, an earlier minus a later date `-7 months 10 days`, and equal instants `0 seconds`. Adding it back to the first date gives exactly the second. Between two whole days the difference is whole calendar days (`.days` is `224`, also across a daylight-saving change); between times it is the elapsed time (`.hours` of 28 March 12:00 to 29 March 12:00 is `23`).

| Signature | Returns | Example → result |
| --- | --- | --- |
| `duration(text)`, `duration(ms)` | a duration from text or milliseconds | `duration("36h")` → `1 day 12 hours` |
| `du.years`, `du.months`, `du.weeks`, `du.days`, `du.hours`, `du.minutes`, `du.seconds`, `du.milliseconds` | the whole length in that unit, with fractions; months and years follow the calendar from the start of a difference (otherwise from now) | `duration("90m").hours` → `1.5` |
| `du.format(pattern?, language?)` | readable text in the app language or `language`; with a pattern of `y`, `M`, `w`, `d`, `h`, `m`, `s`, `S` (doubled for two digits) where the largest unit takes the rest | `duration("26h 30m").format("h:mm")` → `26:30`; `.format("", "de")` → `1 Tag 2 Stunden 30 Minuten` |
| `du.iso()` | ISO 8601 text | `duration("-90m").iso()` → `-PT1H30M` |
| `du.abs()` | the duration without its minus sign | |
| `du.isEmpty()` | whether it is zero | |
| `number(du)` | its length in milliseconds | `number(duration("1m"))` → `60000` |

Durations add and subtract (`duration("2h") + "30m"` → `2 hours 30 minutes`), multiply and divide by numbers (`duration("1d") / 2` → `12 hours`), divide by each other to a number (`duration("3h") / duration("1h")` → `3`), compare by length (`duration("1d") == "24h"` is `true`), and sort and group by length. A duration plus a plain number, or division by zero, is an error. A duration cell shows readable text with every unit down to seconds (milliseconds only below a minute) in the app language. Lists of durations have `sum`, `mean`, `median`, `min` and `max`, and a duration column offers the table summaries **Sum**, **Average**, **Min**, **Max** and **Median**.

### Number formatting

These return text and format in English unless a locale such as `"de-CH"` is given.

| Signature | Returns | Edge behaviour |
| --- | --- | --- |
| `n.currency(code, locale?)` | amount in a currency (`(1234.5).currency("CHF")` → `CHF 1,234.50`) | a code that is not three letters or an invalid locale is an error |
| `n.percent(digits?)` | percentage (`0.256` → `25.6%`), up to two decimals or exactly `digits` | digits 0–20 |
| `n.unit(unit, locale?)` | number with a unit such as `kilometer`, `celsius`, `kilometer-per-hour` | an unknown unit is an error |
| `n.format(locale?)` | number with digit grouping | an invalid locale is an error |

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

# Bases

## Your notes as live tables and boards

Turn notes and their properties into live tables, card galleries, boards and calendars, with filters, formulas and summaries, saved as plain files in your realm.

![A studio's projects as cards with cover images, client, discipline and status](gallery/dark/cards.png)

## Your notes as a database

A base is a `.base` file that lists the notes you choose: everything in a folder, everything with a tag, or any rule you build in **Filter**. Any property in the notes' frontmatter can be a column you sort, group, filter by and edit in place.

![Tasks grouped by project, with summed hours per group and a progress formula](gallery/dark/table.png)

**Group** splits the rows by any property, and **Summarize…** on a column header adds a sum, average, count or another summary under each group and the whole table. Formulas compute new columns from the others, such as hours logged against the estimate as a percentage, and the formula editor suggests properties and functions as you type.

## Boards and calendars

![The same tasks on a kanban board with one column per status](gallery/dark/board.png)

One base can hold several views of the same notes. A board shows one column per value of a property: drag a card to another column and its note's property changes with it. Each column's **New** button creates a note that already has that value.

![A month calendar of planned journal posts, placed by their date property](gallery/dark/calendar.png)

A calendar places each note on the day of a date property, across several days when it has an end date. Switch between **Day**, **Week**, **Month** and **Year**, drag an event to move its dates, or click an empty day to create a note dated that day. Notes with coordinates can also be shown as pins on a map.

## Inside your notes

![A project note with a live task table and a list of posts embedded from two bases](gallery/dark/embed.png)

Embed any view in a note with `![[Tasks.base#Release 2.0]]`, or write a base straight into a note as a `base` code block. Embedded views stay live: edit a cell, tick a checkbox or add a row without leaving the note.

## Your data

- **Plain files.** A base is a short YAML file in your realm that holds only the filters, formulas and views. The rows are your notes, and every edit in a base is written to the note's frontmatter.
- **Property types.** A type you choose under **Property type** applies in every base of the realm and is kept in Bases' own data folder as `property-types.json`; your notes are not changed.
- **Local.** Bases reads the realm's own index and makes no network requests, apart from loading map tiles from `tiles.openfreemap.org` when a map view is open.
- **Export.** **Copy to clipboard** pastes into a spreadsheet as columns, **Copy as Markdown** gives a Markdown table, and **Export CSV…** saves a `.csv` file to your download folder.

[repository]: https://github.com/valley-app/valley-plugin-bases

# Changelog

## 3.0.3

- With one base open twice side by side, each footer changes the view and the view mode of its own copy. Before, a footer could change the other copy, and Valley refused the change from an automation while two bases were open.
- Needs Valley with plugin SDK 9.4.

## 3.0.2

- What you type into an open cell stays there and is saved. In a base opened in its own tab, every letter after the first one was dropped at once. The search and the text fields in the menus had the same fault.

## 3.0.1

- With one base open twice side by side, the view and the view mode in the footer change the copy whose tab you chose last or that you just opened. Before, they could change the other one.

## 3.0.0

- Bases' id is now `valley.bases`. Your `.base` files and the `base` blocks in your notes stay as they are.
- Needs Valley with plugin SDK 9.3.
- A filter rule moved from a text property to a checkbox property no longer keeps the old text. It becomes "is not ticked", which is what the row shows. The same goes for a rule that had no value, such as "is empty".
- A cell you opened and left without typing no longer writes its old value over one that changed in the note meanwhile.
- Text you typed into a cell is not written over a value that changed in the note while you were typing. Bases says so and quotes your text, and the text stays in the cell as long as the cell is shown: open the cell again to save it, or press Escape there to drop it. When the tab is closed or the row leaves the view, that text is gone.
- Text you typed into a cell is saved when its row leaves the view before you leave the cell.
- **What you typed last is saved when you leave the tab.** A base that was left within a third of a second of the last change stayed unsaved until it was opened again, and a cell you typed into just before could be lost. When a closing tab asks and you choose not to save, what Bases has already saved stays. Text still open and edits not saved yet are dropped; before, they came back with the base. A second tab that shows the same base keeps its edits.
- The fields of the view, limit, display name, formula, separator and map center save only what you typed, and the sort menu changes the rules as they are now. A base that changed on disk while its menu was open keeps the change.
- **New base** in the file tree reports a failure the way every other command of Valley does, instead of in a dialog of its own.
- Switching Bases off, reloading it or putting it to sleep shows no error.
- The footer lists the 200 views around the active one when a base has more. The view picker still lists all of them.

### Commands, for scripts, workflows and agents

- Command ids now start with `valley.bases:`. Valley still finds them under `bases:`.
- `view-inspect` names in `command` which command runs each action.
- `view-note-action` is new. It runs the two actions that change a note from a view, `cell-property-save` and `new-note`, and needs that note's path in `note`. `view-action` refuses them. That is how a question or a rule of Valley still sees which note changes.
- If you told Valley to block `view-action` or to ask before it, set the same for `view-note-action`: cell saves and new notes run through it now, and your setting does not move by itself.
- `view-read` needs the note in `note` for `cell-inspect`. It answers an agent, a script or another plugin only the properties of that note, no longer formula and file columns: they can show what another note says.
- `view-inspect` no longer lists the notes and coordinates on a map.
- `create` also takes `path`: a folder, or a file to create the base beside.
- An approval of an action in a view is tied to a short name of the base as it was when you were asked, no longer to its whole content.
- `view-control` is new and hidden: the footer uses it. `viewer:control` can now change the view and the view mode in the footer.
- An approval of `add-view`, `add-item` or `copy-table` ends when the base is edited or another base comes to the front.
- The Workflow provider `bases` is now `valley.bases`. A saved workflow names the provider in its file: its Bases blocks run again after Valley's id tool has gone over the realm, or after they were chosen anew.

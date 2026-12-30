# Changelog

## 3.0.0

- Bases' id is now `valley.bases`. Your `.base` files and the `base` blocks in your notes stay as they are.
- Needs Valley with plugin SDK 9.3.
- A filter rule moved from a text property to a checkbox property no longer keeps the old text. It becomes "is not ticked", which is what the row shows.
- **New base** in the file tree reports a failure the way every other command of Valley does, instead of in a dialog of its own.
- Switching Bases off, reloading it or putting it to sleep shows no error.
- The footer lists the 200 views around the active one when a base has more. The view picker still lists all of them.

### Commands, for scripts, workflows and agents

- Command ids now start with `valley.bases:`. Valley still finds them under `bases:`.
- `view-inspect` names in `command` which command runs each action.
- `view-note-action` is new. It runs the two actions that change a note from a view, `cell-property-save` and `new-note`, and needs that note's path in `note`. `view-action` refuses them. That is how a question or a rule of Valley still sees which note changes.
- `view-read` needs the note in `note` for `cell-inspect`.
- `create` also takes `path`: a folder, or a file to create the base beside.
- An approval of an action in a view is tied to a short name of the base as it was when you were asked, no longer to its whole content.
- `view-control` is new and hidden: the footer uses it.
- The Workflow provider `bases` is now `valley.bases`. A saved workflow names the provider in its file: its Bases blocks run again after Valley's id tool has gone over the realm, or after they were chosen anew.

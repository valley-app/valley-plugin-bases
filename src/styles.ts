import maplibreCss from 'maplibre-gl/dist/maplibre-gl.css'

const css = `
.base-surface { --base-row-height: 30px; --base-cell-padding: 8px; --base-font-size: var(--small-font-size, 0.8125rem); --base-border: var(--border-light, var(--border-medium));
  position:relative; display:flex; flex-direction:column; min-height:0; height:100%; color:var(--text-color); background:var(--surface-color-alt); font-size:var(--base-font-size); container-type:inline-size; }
.base-surface.is-embedded { height:auto; max-height:600px; box-sizing:border-box; border:1px solid var(--base-border); border-radius:var(--radius-sm); }
/* A full embed grows with every row; its view keeps only a horizontal scroller for wide tables. */
.base-surface.is-embedded.is-full { max-height:none; }
.base-surface.is-full .base-view:not(.base-calendar-view) { flex:0 0 auto; overflow-y:hidden; scrollbar-gutter:auto; }
.base-source-editor { flex:1; min-height:0; display:flex; overflow:hidden; }
.base-source-editor > * { flex:1; min-width:0; min-height:0; }
.base-icon { flex:0 0 auto; display:block; }
.base-visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.base-cell-input[aria-invalid] { box-shadow:inset 0 0 0 1px var(--negative-color, var(--danger)); }
.base-empty { padding:var(--space-4, 16px); color:var(--text-secondary); }

/* Toolbar */
.base-header { flex:0 0 auto; border-bottom:1px solid var(--base-border); background:var(--surface-color-alt); }
.base-surface.is-embedded .base-header { background:var(--surface-color); border-radius:var(--radius-sm) var(--radius-sm) 0 0; }
.base-toolbar { display:flex; align-items:center; gap:4px; height:calc(var(--app-bar-height) - 1px); padding:0 8px; box-sizing:border-box; overflow:hidden; -webkit-app-region:no-drag; }
.base-toolbar-spacer { flex:1 1 auto; min-width:4px; }
.base-toolbar-button { flex:0 0 auto; display:inline-flex; align-items:center; gap:4px; height:28px; padding:0 6px; border:0; border-radius:var(--radius-sm); background:transparent;
  color:var(--text-secondary); font:inherit; font-size:var(--base-font-size); white-space:nowrap; cursor:pointer; }
.base-toolbar-button:hover, .base-toolbar-button:focus-visible { background:var(--hover-bg); color:var(--text-color); outline:none; }
.base-toolbar-button.is-active { color:var(--accent-color); }
.base-toolbar-button.is-danger { color:var(--negative-color, var(--danger)); }
.base-toolbar-button:disabled { opacity:.45; cursor:default; }
.base-toolbar-button:disabled:hover { background:transparent; color:var(--text-secondary); }
.base-toolbar-views { flex:0 1 auto; min-width:0; color:var(--text-color); font-weight:var(--font-medium, 500); }
.base-toolbar-views .base-toolbar-label { overflow:hidden; text-overflow:ellipsis; }
.base-toolbar-aux { color:var(--text-tertiary, var(--text-secondary)); margin-left:2px; }
.base-toolbar-count { flex:0 1 auto; min-width:0; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); padding:0 4px; }
.base-toolbar-count .base-toolbar-label { overflow:hidden; text-overflow:ellipsis; }
@container (width < 600px) { .base-toolbar-button:not(.base-toolbar-views):not(.base-toolbar-count) .base-toolbar-label { display:none; } }
.base-toolbar.is-compact .base-toolbar-button:not(.base-toolbar-views):not(.base-toolbar-count) .base-toolbar-label { display:none; }
.base-toolbar-count.is-active { color:var(--accent-color); }

.base-search-row { display:flex; flex:0 0 auto; align-items:center; gap:8px; height:var(--app-bar-height, 38px); box-sizing:border-box; padding:0 var(--search-field-inline-inset, 5px); border-bottom:1px solid var(--base-border); }
.base-search.search-field { flex:1 1 0; display:flex; align-items:center; min-width:0; width:auto; box-sizing:border-box; gap:var(--search-field-gap, 5px);
  height:var(--search-field-height, 31px); min-height:var(--search-field-height, 31px); max-height:var(--search-field-height, 31px); padding:0 var(--search-field-padding, 8px);
  border:1px solid var(--search-field-border, var(--border-medium)); border-radius:3px;
  background:var(--search-field-bg, var(--container-color-alt)); color:var(--search-field-text, var(--text-color)); font:inherit; }
.base-search.search-field:hover { border-color:var(--search-field-border-hover, var(--border-medium)); }
.base-search.search-field:focus-within { border-color:var(--search-field-focus, var(--accent-color)); outline:none; box-shadow:none; }
.base-search > .search-field-input, .base-search > .search-field-input:is(:hover, :focus, :focus-visible) { flex:1 1 0; min-width:0; width:0; height:100%; min-height:0; max-height:100%; box-sizing:border-box;
  margin:0; padding:0; border:0; border-radius:0; outline:none; box-shadow:none; appearance:none; background:transparent; color:inherit; font:inherit; line-height:normal; }
.base-search > .search-field-input::placeholder { color:var(--search-field-placeholder, var(--text-secondary)); opacity:1; }
.base-search > .search-field-icon { color:var(--search-field-placeholder, var(--text-secondary)); pointer-events:none; }
.base-search > .base-search-clear, .base-search > .base-search-clear:is(:focus, :focus-visible) { flex:0 0 20px; display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; min-height:0;
  margin:0; padding:0; border:0; outline:none; box-shadow:none; background:transparent; color:var(--text-secondary); cursor:pointer; border-radius:var(--radius-sm, 4px); }
.base-search > .base-search-clear:is(:hover, :focus-visible) { background:var(--hover-bg); color:var(--text-color); }
.base-search-count { color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); white-space:nowrap; }
.base-error { padding:0 8px; color:var(--warning-color, var(--color-orange)); font-size:var(--small-font-size, 0.8125rem); text-align:center; user-select:text; }
.base-error p { margin:12px 0; }

/* Shared values */
.base-link { color:var(--markdown-internal-link, var(--accent-color)); text-decoration:none; cursor:pointer; }
.base-link:hover { text-decoration:underline; }
.base-link.is-unresolved { color:var(--markdown-unresolved-link, var(--accent-color)); opacity:.75; }
.base-link.is-external { color:var(--markdown-link, var(--accent-color)); }
.base-checkbox { width:14px; height:14px; margin:0; accent-color:var(--accent-color); cursor:pointer; }
.base-checkbox:disabled { cursor:default; opacity:1; }
.base-value-list { display:inline-flex; gap:6px; flex-wrap:nowrap; }
.base-value-list-truncated { align-self:center; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); white-space:nowrap; }
.base-value-number { font-variant-numeric:tabular-nums; }
.base-value-image { max-height:calc(var(--base-body-row-height, var(--base-row-height)) - 6px); max-width:100%; object-fit:contain; vertical-align:middle; }
.base-value-icon { display:inline-flex; color:var(--text-color); }
.base-tag, .base-pill.is-tag { color:var(--tint-violet-text, var(--accent-color)); background:var(--tint-violet-bg, var(--accent-soft-bg)); }
.base-tag { display:inline-flex; align-items:center; height:20px; padding:0 8px; border-radius:10px; font-size:var(--smaller-font-size, 0.75rem); }
.base-formula-error { display:inline-flex; align-items:center; gap:4px; min-width:0; color:var(--negative-color, var(--danger)); font-size:var(--smaller-font-size, 0.75rem);
  text-decoration:underline dotted; text-underline-offset:2px; }
.base-formula-error .base-icon { opacity:.6; }
.base-formula-error-message { overflow:hidden; text-overflow:ellipsis; }
.base-date-icon { display:inline-block; margin-right:4px; vertical-align:-2px; color:var(--text-tertiary, var(--text-secondary)); }

/* Property editors */
.base-cell-text { display:block; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-cell-text.is-number { text-align:right; font-variant-numeric:tabular-nums; }
.base-cell-text[data-invalid] { color:var(--negative-color, var(--danger)); }
.base-cell-input { width:100%; height:100%; min-height:calc(var(--base-row-height) - 2px); box-sizing:border-box; border:0; outline:none; padding:0 var(--base-cell-padding);
  background:var(--surface-color); color:var(--text-color); font:inherit; }
.base-cell-input.is-number { text-align:right; font-variant-numeric:tabular-nums; }
.base-pills { display:flex; align-items:center; gap:4px; flex-wrap:nowrap; min-width:0; overflow:hidden; }
.base-pill { display:inline-flex; align-items:center; gap:2px; height:20px; padding:0 4px 0 8px; border-radius:10px; background:var(--container-color-alt); color:var(--text-color);
  font-size:var(--smaller-font-size, 0.75rem); white-space:nowrap; flex:0 0 auto; }
.base-pill-remove { display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; border:0; border-radius:8px; padding:0; background:transparent;
  color:inherit; opacity:.55; cursor:pointer; }
.base-pill-remove:hover { opacity:1; background:var(--hover-bg); }
.base-pill-input { flex:1 0 60px; min-width:60px; height:20px; border:0; outline:none; background:transparent; color:var(--text-color); font:inherit; }

/* Table */
.base-view { position:relative; flex:1 1 auto; min-height:0; overflow:auto; scrollbar-gutter:stable; }
.base-table { position:relative; display:flex; flex-direction:column; min-width:100%; width:max-content; background:var(--container-color, var(--surface-color-alt)); }
.base-tr { display:grid; position:relative; width:100%; min-height:var(--base-row-height); background:var(--surface-color-alt); }
.base-td { position:relative; display:flex; align-items:center; min-width:0; height:var(--base-row-height); box-sizing:border-box;
  box-shadow:inset -1px 0 0 var(--base-border), inset 0 -1px 0 var(--base-border); white-space:nowrap; outline:none; }
.base-td:focus-visible, .base-row .base-td:focus, .base-td.is-editing { box-shadow:0 0 0 2px var(--accent-color); border-radius:2px; z-index:1; }
.base-row .base-td { height:var(--base-body-row-height, var(--base-row-height)); }
.is-multiline .base-row .base-td { align-items:flex-start; padding-top:5px; white-space:normal; }
.is-multiline .base-row .base-cell-text { white-space:normal; display:-webkit-box; -webkit-box-orient:vertical; overflow:hidden; }
.base-table-cell { display:flex; align-items:center; width:100%; min-width:0; height:100%; padding:0 var(--base-cell-padding); box-sizing:border-box; overflow:hidden; }
.is-multiline .base-row .base-table-cell { align-items:flex-start; }
.base-table-cell > * { min-width:0; }
.base-table-cell.is-number { justify-content:flex-end; text-align:right; }
.base-table-cell.is-checkbox { justify-content:center; }
.base-type-mismatch, .base-type-mismatch .base-cell-text, .base-type-mismatch .base-pill, .base-type-mismatch .base-link, .base-type-mismatch .base-value-text { color:var(--warning-color, var(--color-orange)); }
.base-table-cell .base-value-text, .base-table-cell .base-link { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-tbody .base-row:hover { background:var(--hover-bg); }
.base-thead { position:sticky; top:0; z-index:3; background:var(--surface-color-alt); box-shadow:inset 0 -1px 0 var(--base-border); }
.base-th { cursor:default; user-select:none; }
.base-th:hover { background:var(--hover-bg); }
.base-th.is-dragging { opacity:.5; }
.base-table-header { display:flex; align-items:center; width:100%; min-width:0; height:100%; overflow:hidden; }
.base-th[data-sort] .base-table-header { -webkit-mask-image:linear-gradient(to left, transparent 24px, black 24px); mask-image:linear-gradient(to left, transparent 24px, black 24px); }
.base-table-header-label { display:flex; align-items:center; gap:4px; min-width:0; padding:0 var(--base-cell-padding); color:var(--text-secondary); font-weight:400; }
.base-table-header-icon { display:flex; align-items:center; color:var(--text-tertiary, var(--text-secondary)); }
.base-table-header-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-table-header-sort { position:absolute; right:0; top:0; height:100%; display:flex; align-items:center; padding-right:6px; color:var(--text-secondary); }
.base-column-resizer { position:absolute; right:-3px; top:0; bottom:0; width:6px; cursor:col-resize; z-index:4; touch-action:none; }
.base-column-resizer:hover, .base-column-resizer:focus-visible { background:var(--accent-color); opacity:.6; outline:none; }
.base-group-heading { display:flex; width:100%; align-items:baseline; gap:4px; height:var(--base-row-height); line-height:var(--base-row-height); padding:0 var(--base-cell-padding);
  position:sticky; left:0; box-sizing:border-box; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.base-group-property { color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-group-value { font-weight:var(--font-semi-bold, 600); font-size:var(--base-font-size); overflow:hidden; text-overflow:ellipsis; }
.base-group-value .base-link { color:inherit; }
.base-table-group { padding-top:10px; }
.base-table-group:first-of-type { padding-top:0; }
.base-virtual-spacer { flex:none; pointer-events:none; list-style:none; }
.base-table-view.is-windowed .base-group-heading { height:auto; padding-top:10px; }
.base-tr.base-group-summary-row { background:var(--container-color, var(--surface-color-alt)); }
.base-table-footer { position:sticky; bottom:0; z-index:2; background:var(--surface-color-alt); }
.base-table-footer .base-td { box-shadow:none; }
.base-summary-cell { display:flex; align-items:center; justify-content:flex-end; width:100%; height:100%; padding:0 var(--base-cell-padding) 0 2px; border:0; background:transparent;
  color:var(--text-secondary); font:inherit; cursor:pointer; overflow:hidden; }
.base-summary-cell:hover { background:var(--hover-bg); }
.base-summary-cell:disabled { cursor:default; }
.base-summary-content { display:flex; align-items:center; gap:6px; max-width:100%; overflow:hidden; white-space:nowrap; }
.base-summary-name { color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); overflow:hidden; text-overflow:ellipsis; }
.base-summary-value { color:var(--text-color); }
.base-summary-placeholder { opacity:0; font-size:var(--smaller-font-size, 0.75rem); }
.base-summary-cell:hover .base-summary-placeholder { opacity:1; }

/* Cards */
.base-cards-view { padding:12px; }
.base-cards-grid { display:grid; gap:12px; }
.base-cards-group { padding-bottom:16px; }
.base-cards-group + .base-cards-group { padding-top:4px; border-top:1px solid var(--base-border); }
.base-cards-group .base-group-heading { position:static; padding:4px 0 8px; height:auto; line-height:1.4; }
.base-cards-view.is-windowed > .base-group-heading { position:static; padding:4px 0 8px; height:auto; line-height:1.4; }
.base-cards-view.is-windowed > .base-group-heading.is-later { padding-top:8px; border-top:1px solid var(--base-border); }
.base-card { display:flex; flex-direction:column; min-width:0; overflow:hidden; border-radius:var(--radius, 8px); background:var(--surface-color); cursor:pointer;
  box-shadow:0 0 0 1px var(--base-border); transition:box-shadow var(--duration-fast, .12s) ease-in-out; }
.base-card:hover { box-shadow:0 0 0 1px var(--border-medium); }
.base-card-cover { position:relative; width:100%; overflow:hidden; background:var(--container-color, var(--container-color-alt)); }
.base-card-cover img { position:absolute; inset:0; width:100%; height:100%; }
.base-card-content { display:flex; flex-direction:column; gap:8px; padding:8px 0 2px; min-width:0; }
.base-card-title { padding:0 8px; height:24px; line-height:24px; color:var(--text-color); font-weight:var(--font-semi-bold, 600); font-size:var(--normal-font-size, 0.9375rem);
  text-decoration:none; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-card-title:hover { color:var(--markdown-internal-link, var(--accent-color)); }
.base-card-property { display:flex; flex-direction:column; min-width:0; }
.base-card-label { padding:0 8px; color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-card-value { height:24px; padding:0 8px; display:flex; align-items:center; min-width:0; overflow:hidden; }
.base-card-value .base-cell-text { white-space:nowrap; }
.base-card-value .base-cell-input { padding:0 4px; min-height:24px; border-radius:var(--radius-sm); }
.base-card .base-pill-remove { display:none; }
.base-card-empty { color:var(--text-tertiary, var(--text-secondary)); }

/* List */
.base-list-view { padding:12px 24px; }
.base-list { margin:0; padding-left:20px; line-height:1.45; }
.base-list-item { padding:1px 0; }
.base-list.is-none { list-style:none; padding-left:4px; }
.base-list.is-bullet { list-style:disc; }
.base-list-item::marker { color:var(--text-tertiary, var(--text-secondary)); }
.base-list-separator { color:var(--text-secondary); white-space:pre; }
.base-list-nested { margin:0; padding-left:28px; list-style:disc; border-left:1px solid var(--base-border); margin-left:-18px; padding-left:46px; }
.base-list-group + .base-list-group { margin-top:12px; }
.base-list-group .base-group-heading { position:static; padding:0; }
.base-list.is-windowed > .base-group-heading { position:static; padding:0; margin-left:-20px; }
.base-list.is-none.is-windowed > .base-group-heading { margin-left:-4px; }
.base-list.is-windowed > .base-group-heading.is-later { height:auto; padding-top:12px; }

/* Kanban */
.base-kanban-view { padding:12px; }
.base-kanban-board { display:flex; align-items:stretch; gap:12px; min-height:100%; width:max-content; }
.base-kanban-board::after { content:''; flex:0 0 1px; }
.base-kanban-column { flex:0 0 var(--base-kanban-column-width, 280px); width:var(--base-kanban-column-width, 280px); display:flex; flex-direction:column; gap:8px; box-sizing:border-box; padding:6px;
  border-radius:var(--radius, 8px); background:var(--container-color, var(--container-color-alt)); box-shadow:0 0 0 1px var(--base-border); }
.base-kanban-column.is-card-target { box-shadow:0 0 0 2px var(--accent-color); }
.base-kanban-column.is-column-target { box-shadow:inset 3px 0 0 var(--accent-color), 0 0 0 1px var(--base-border); }
.base-kanban-column-header { display:flex; align-items:center; gap:6px; min-height:26px; padding:0 4px; cursor:grab; user-select:none; }
.base-kanban-column-header:active { cursor:grabbing; }
.base-kanban-column-title { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:var(--font-semi-bold, 600); }
.base-kanban-column-title .base-link { color:inherit; }
.base-kanban-column-count { flex:0 0 auto; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); font-variant-numeric:tabular-nums; }
.base-kanban-cards { display:flex; flex-direction:column; gap:8px; min-height:8px; }
.base-kanban-cards .base-card.is-draggable { cursor:grab; }
.base-kanban-cards .base-card.is-draggable:active { cursor:grabbing; }
.base-kanban-new { display:flex; align-items:center; gap:6px; height:28px; padding:0 6px; border:0; border-radius:var(--radius-sm); background:transparent; color:var(--text-secondary);
  font:inherit; cursor:pointer; text-align:left; }
.base-kanban-new:hover { background:var(--hover-bg); color:var(--text-color); }
.base-kanban-new:disabled { opacity:.45; cursor:default; background:transparent; }
.base-kanban-placeholder { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; padding:32px 16px; color:var(--text-secondary); text-align:center; }
.base-kanban-placeholder > .base-icon { color:var(--text-tertiary, var(--text-secondary)); }
.base-kanban-placeholder-title { color:var(--text-color); font-weight:var(--font-semi-bold, 600); font-size:var(--normal-font-size, 0.9375rem); }
.base-notice { display:flex; align-items:center; gap:6px; margin:6px 8px; padding:4px 4px 4px 8px; border-radius:var(--radius-sm); background:var(--container-color-alt, var(--hover-bg)); color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-notice-text { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; user-select:text; }
.base-view-missing { margin:6px 8px; padding:6px 8px; border-radius:var(--radius-sm); background:var(--container-color-alt, var(--hover-bg)); color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-empty-rows .base-empty-new { margin-top:6px; border:1px solid var(--base-border); }
.base-kanban-placeholder .base-picker { margin-top:6px; border:1px solid var(--base-border); }

/* Calendar */
.base-calendar-view { display:flex; flex-direction:column; overflow:hidden; scrollbar-gutter:auto; container:base-calendar / inline-size; }
.base-calendar-view.is-embedded { height:560px; flex:0 0 auto; }
.base-surface.has-embed-size .base-calendar-view.is-embedded { height:auto; flex:1 1 auto; min-height:0; }
.base-calendar-toolbar { flex:0 0 auto; display:flex; align-items:center; gap:6px; height:37px; padding:0 12px; box-sizing:border-box; border-bottom:1px solid var(--base-border); overflow-x:auto; scrollbar-width:none; }
.base-calendar-toolbar::-webkit-scrollbar { display:none; }
.base-calendar-title { flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; margin:0 4px 0 2px; color:var(--title-color, var(--text-color)); font-size:var(--small-font-size, 0.875rem); font-weight:var(--font-semi-bold, 600); white-space:nowrap; }
.base-calendar-count { flex:none; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); white-space:nowrap; font-variant-numeric:tabular-nums; }
.base-calendar-spacer { flex:1 1 auto; min-width:8px; }
.base-calendar-modes { display:inline-flex; flex:none; gap:2px; }
.base-calendar-mode, .base-calendar-today { display:inline-flex; align-items:center; flex:none; height:var(--shell-control-toolbar, 26px); padding:0 8px; border:0; border-radius:var(--radius-sm); background:transparent; color:var(--text-secondary); font:inherit; font-size:var(--small-font-size, 0.875rem); cursor:pointer; white-space:nowrap; }
.base-calendar-mode:hover, .base-calendar-today:hover { background:var(--hover-bg); color:var(--title-color, var(--text-color)); }
.base-calendar-mode.is-active, .base-calendar-mode.is-active:hover { background:var(--accent-tint-bg, var(--accent-soft-bg, var(--hover-bg))); color:var(--title-color, var(--text-color)); }
.base-calendar-divider { flex:none; width:1px; height:14px; margin:0 4px; background:var(--border-light, var(--base-border)); }
.base-calendar-nav { display:flex; align-items:center; flex:none; gap:2px; }
/* Narrow calendars give up the note count first, then fold the modes into a dropdown, then shorten the title (December 2026 → Dec 2026). */
.base-calendar-title-short, .base-calendar-mode-menu { display:none; }
.base-calendar-mode-menu { flex:none; }
.base-calendar-mode-picker { flex:none; height:var(--shell-control-toolbar, 26px); color:var(--title-color, var(--text-color)); font-size:var(--small-font-size, 0.875rem); }
@container base-calendar (max-width: 700px) { .base-calendar-count { display:none; } }
@container base-calendar (max-width: 560px) { .base-calendar-modes { display:none; } .base-calendar-mode-menu { display:inline-flex; } }
@container base-calendar (max-width: 420px) {
  .base-calendar-title-long { display:none; }
  .base-calendar-title-short { display:inline; }
  .base-calendar-toolbar { gap:4px; padding:0 8px; }
  .base-calendar-divider { display:none; }
}
@container base-calendar (max-width: 300px) { .base-calendar-today { display:none; } }
.base-calendar-month.is-slide-next, .base-calendar-year.is-slide-next { animation:base-calendar-in-next .18s ease-out; }
.base-calendar-month.is-slide-prev, .base-calendar-year.is-slide-prev { animation:base-calendar-in-prev .18s ease-out; }
@keyframes base-calendar-in-next { from { transform:translateX(32px); opacity:.3; } to { transform:none; opacity:1; } }
@keyframes base-calendar-in-prev { from { transform:translateX(-32px); opacity:.3; } to { transform:none; opacity:1; } }
@media (prefers-reduced-motion: reduce) { .base-calendar-month.is-slide-next, .base-calendar-month.is-slide-prev, .base-calendar-year.is-slide-next, .base-calendar-year.is-slide-prev { animation:none; } }
.base-calendar-year { flex:1 1 auto; min-height:0; overflow-y:auto; display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:20px 24px; align-content:start; padding:16px; }
.base-calendar-mini { display:flex; flex-direction:column; gap:6px; min-width:0; }
.base-calendar-mini-title { align-self:flex-start; padding:2px 4px; margin-left:-4px; border:0; border-radius:var(--radius-sm); background:transparent; color:var(--title-color, var(--text-color)); font:inherit; font-weight:var(--font-semi-bold, 600); text-transform:capitalize; cursor:pointer; }
.base-calendar-mini-title:hover { background:var(--hover-bg); }
.base-calendar-mini-grid { display:grid; grid-template-columns:repeat(7, minmax(0, 1fr)); gap:2px; }
.base-calendar-mini-weekday { text-align:center; color:var(--text-tertiary, var(--text-secondary)); font-size:0.62rem; text-transform:capitalize; }
.base-calendar-mini-day { position:relative; display:flex; align-items:center; justify-content:center; aspect-ratio:1; min-width:0; padding:0; border:0; border-radius:50%; background:transparent; color:var(--text-secondary); font:inherit; font-size:var(--smaller-font-size, 0.75rem); font-variant-numeric:tabular-nums; cursor:pointer; }
.base-calendar-mini-day.is-outside { cursor:default; }
.base-calendar-mini-day:not(.is-outside):hover { background:var(--hover-bg); color:var(--text-color); }
.base-calendar-mini-day.has-events { color:var(--text-color); font-weight:var(--font-semi-bold, 600); }
.base-calendar-mini-day.has-events::after { content:''; position:absolute; bottom:2px; left:50%; width:4px; height:4px; border-radius:50%; background:var(--accent-color); transform:translateX(-50%); }
.base-calendar-mini-day.is-today { background:var(--tint-red-text, var(--negative-color, #e5484d)); color:#fff; font-weight:var(--font-semi-bold, 600); }
.base-calendar-mini-day.is-today:hover { background:var(--tint-red-text, var(--negative-color, #e5484d)); color:#fff; }
.base-calendar-mini-day.is-today.has-events::after { background:#fff; }
.base-calendar-month { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; }
.base-calendar-weekdays { flex:0 0 auto; display:grid; grid-template-columns:repeat(7, minmax(0, 1fr)); border-bottom:1px solid var(--base-border); }
.base-calendar-weekday { padding:4px 6px; color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); text-transform:capitalize; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-calendar-weeks { flex:1 1 auto; min-height:0; display:grid; align-content:start; overflow-y:auto; }
.base-calendar-week { position:relative; display:grid; grid-template-columns:repeat(7, minmax(0, 1fr)); min-height:0; overflow:hidden; border-bottom:1px solid var(--base-border); }
.base-calendar-weeks .base-calendar-week { min-height:96px; }
.base-calendar-day { position:relative; z-index:0; min-width:0; box-shadow:inset -1px 0 0 var(--base-border); cursor:default; }
.base-calendar-day.is-outside { background:var(--container-color, var(--container-color-alt)); }
.base-calendar-day.is-outside .base-calendar-day-number { color:var(--text-tertiary, var(--text-secondary)); }
.base-calendar-day.is-drop-target, .base-calendar-column.is-drop-target { background:var(--accent-soft-bg, var(--hover-bg)); }
.base-calendar-day-number { display:inline-flex; align-items:center; justify-content:center; min-width:20px; height:20px; margin:2px 4px; padding:0 4px; box-sizing:border-box; border-radius:10px;
  color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); font-variant-numeric:tabular-nums; }
.is-today > .base-calendar-day-number, .base-calendar-column-head.is-today .base-calendar-day-number { background:var(--accent-color); color:var(--text-on-accent, #fff); font-weight:var(--font-semi-bold, 600); }
.base-calendar-event { position:relative; z-index:1; display:flex; flex-direction:column; align-items:stretch; min-width:0; min-height:18px; margin:1px 3px; padding:1px 6px; box-sizing:border-box; border-radius:4px;
  font-size:var(--smaller-font-size, 0.75rem); line-height:16px; overflow:hidden; cursor:pointer; outline:none; color:var(--text-color); }
.base-calendar-event.is-timed { background:var(--container-color-alt, var(--hover-bg)); }
.base-calendar-event-line { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 4px; min-width:0; }
.base-calendar-event-line > .base-calendar-event-dot { align-self:center; }
.base-calendar-event.is-bar { border-radius:1px; padding-left:8px; background:var(--accent-soft-bg, var(--container-color-alt)); color:var(--accent-text, var(--text-color)); }
.base-calendar-event.is-bar::before, .base-calendar-event.is-block::before { content:''; position:absolute; left:0; top:0; bottom:0; width:3px; background:var(--accent-color); }
.base-calendar-event.is-bar.continues-before { border-top-left-radius:0; border-bottom-left-radius:0; margin-left:0; padding-left:6px; }
.base-calendar-event.is-bar.continues-before::before { content:none; }
.base-calendar-event.is-bar.continues-after { border-top-right-radius:0; border-bottom-right-radius:0; margin-right:0; }
.base-calendar-event.is-timed:hover, .base-calendar-event:focus-visible { background:var(--hover-bg); }
.base-calendar-event.is-bar:hover { filter:brightness(1.05); }
.base-calendar-event:focus-visible { box-shadow:0 0 0 2px var(--accent-color); }
.base-calendar-event-dot { flex:0 0 6px; width:6px; height:6px; border-radius:3px; background:var(--accent-color); }
.base-calendar-event-time { flex:0 0 auto; color:var(--text-secondary); font-variant-numeric:tabular-nums; }
.base-calendar-event-title { flex:1 1 7em; min-width:0; overflow:hidden; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow-wrap:break-word; font-weight:var(--font-semi-bold, 600); }
.base-calendar-event-detail { display:flex; align-items:center; min-width:0; min-height:16px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text-secondary); }
.base-calendar-event-detail .base-checkbox { width:12px; height:12px; margin:0; }
.base-calendar-resize { position:absolute; z-index:2; }
.base-calendar-resize.is-horizontal { top:0; right:0; width:6px; height:100%; cursor:ew-resize; }
.base-calendar-resize.is-vertical { left:0; right:0; bottom:0; height:6px; cursor:ns-resize; }
.base-calendar-view.is-dragging .base-calendar-event { pointer-events:none; }
.base-calendar-more { position:relative; z-index:2; align-self:center; justify-self:start; height:16px; margin:0 3px; padding:0 6px; border:0; border-radius:4px; background:transparent;
  color:var(--text-secondary); font:inherit; font-size:var(--smaller-font-size, 0.75rem); cursor:pointer; white-space:nowrap; }
.base-calendar-more:hover { background:var(--hover-bg); color:var(--text-color); }
.base-calendar-timegrid { --base-calendar-gutter:56px; flex:1 1 auto; min-height:0; display:flex; flex-direction:column; }
.base-calendar-timegrid-head, .base-calendar-allday { flex:0 0 auto; display:grid; grid-template-columns:var(--base-calendar-gutter) minmax(0, 1fr); border-bottom:1px solid var(--base-border); }
.base-calendar-timegrid-head { grid-template-columns:var(--base-calendar-gutter) repeat(var(--base-calendar-days), minmax(0, 1fr)); }
.base-calendar-column-head { display:flex; align-items:center; gap:4px; padding:4px 6px; min-width:0; box-shadow:inset -1px 0 0 var(--base-border); }
.base-calendar-column-head .base-calendar-weekday { padding:0; }
.base-calendar-gutter { padding:4px 6px; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); box-shadow:inset -1px 0 0 var(--base-border); }
.base-calendar-week.is-allday { grid-template-columns:repeat(var(--base-calendar-days), minmax(0, 1fr)); border-bottom:0; min-height:24px; padding-bottom:2px; }
.base-calendar-timegrid-body { flex:1 1 auto; min-height:0; overflow:auto; display:grid; grid-template-columns:var(--base-calendar-gutter) repeat(var(--base-calendar-days), minmax(0, 1fr)); }
.base-calendar-hours { position:relative; }
.base-calendar-hour { height:48px; box-sizing:border-box; padding:0 6px; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); text-align:right; transform:translateY(-0.6em); font-variant-numeric:tabular-nums; }
.base-calendar-column { position:relative; height:1152px; box-shadow:inset -1px 0 0 var(--base-border);
  background-image:repeating-linear-gradient(to bottom, var(--base-border) 0, var(--base-border) 1px, transparent 1px, transparent 48px); }
.base-calendar-event.is-block { position:absolute; z-index:1; margin:0; flex-direction:column; align-items:stretch; gap:0; height:auto; padding:2px 6px 2px 8px; border-radius:1px; line-height:1.3; white-space:normal;
  background:var(--accent-soft-bg, var(--container-color-alt)); }
.base-calendar-view { --base-calendar-now-color:var(--tint-red-text, var(--negative-color, #e5484d)); }
.base-calendar-now { position:absolute; z-index:2; left:0; right:0; height:1px; transform:translateY(-50%); background:var(--base-calendar-now-color); opacity:0.3; pointer-events:none; }
.base-calendar-now.is-today { opacity:1; }
.base-calendar-now.is-today::before { content:''; position:absolute; left:0; top:50%; width:8px; height:8px; border-radius:50%; background:var(--base-calendar-now-color); transform:translate(-50%, -50%); }
.base-calendar-now-time { position:absolute; z-index:3; right:4px; left:4px; transform:translateY(-50%); text-align:center; font-size:0.62rem; font-weight:var(--font-semi-bold, 600); font-variant-numeric:tabular-nums; line-height:1.4;
  color:#fff; background:var(--base-calendar-now-color); border-radius:var(--radius-sm, 4px); pointer-events:none; }

/* Map */
.base-map-view { overflow:hidden; min-height:200px; scrollbar-gutter:auto; }
.base-map-view .base-map { position:absolute; inset:0; }
.base-map-view .maplibregl-canvas { outline:none; }
.base-map-controls { position:absolute; top:12px; right:12px; display:flex; flex-direction:column; align-items:center; gap:8px; z-index:2; }
.base-map-control { display:grid; place-items:center; flex:0 0 auto; width:34px; height:34px; padding:0; border:1px solid var(--border-medium); border-radius:50%;
  background:var(--surface-color); color:var(--text-color); cursor:pointer; box-shadow:0 2px 8px rgba(0,0,0,.18); }
.base-map-control:hover { background:var(--container-color-light, var(--hover-bg)); }
.base-map-control:focus-visible { outline:2px solid var(--accent-color); outline-offset:2px; }
.base-map-control .base-icon { width:16px; height:16px; }
.base-map-view .maplibregl-ctrl.maplibregl-ctrl-attrib { margin:0; padding:0 5px; background:var(--container-color); color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-map-view .maplibregl-ctrl.maplibregl-ctrl-attrib.maplibregl-compact { min-height:20px; margin:10px; padding:2px 24px 2px 0; display:flex; align-items:center; box-sizing:content-box;
  border-radius:12px; background:color-mix(in srgb, var(--container-color) 20%, transparent); color:var(--text-tertiary, var(--text-secondary)); }
.base-map-view .maplibregl-ctrl.maplibregl-ctrl-attrib.maplibregl-compact-show { padding:2px 28px 2px 8px; }
.base-map-view.is-dark .maplibregl-ctrl-attrib-button { filter:invert(1); }
.base-map-view .maplibregl-ctrl-attrib a { color:inherit; text-decoration:none; }
.base-map-view .maplibregl-ctrl-attrib a:hover { text-decoration:underline; }
.base-map-popup { min-width:200px; max-width:300px; }
.base-map-popup .maplibregl-popup-content { padding:0; border:1px solid var(--menu-border, var(--border-medium)); border-radius:var(--radius, 8px);
  background:var(--container-color); color:var(--text-color); box-shadow:var(--shadow-popover, 0 4px 16px rgba(0,0,0,.2)); }
.base-map-popup.maplibregl-popup-anchor-bottom .maplibregl-popup-tip { border-top-color:var(--container-color); }
.base-map-popup.maplibregl-popup-anchor-top .maplibregl-popup-tip { border-bottom-color:var(--container-color); }
.base-map-popup.maplibregl-popup-anchor-left .maplibregl-popup-tip { border-right-color:var(--container-color); }
.base-map-popup.maplibregl-popup-anchor-right .maplibregl-popup-tip { border-left-color:var(--container-color); }
.base-map-popup-title { padding:8px; font-size:var(--normal-font-size, 0.875rem); font-weight:var(--font-semi-bold, 600); }
.base-map-popup-title a { color:var(--text-color); text-decoration:none; }
.base-map-popup-title a:hover { color:var(--accent-color); }
.base-map-popup-properties { display:flex; flex-direction:column; gap:8px; }
.base-map-popup-property { font-size:var(--small-font-size, 0.8125rem); }
.base-map-popup-property:last-child { padding-bottom:8px; }
.base-map-popup-property-label { padding:0 8px; font-size:var(--smaller-font-size, 0.75rem); color:var(--text-secondary); }
.base-map-popup-property-value { padding:0 8px; color:var(--text-color); word-break:break-word; }

/* Popovers and menus */
.base-popover { --base-border:var(--border-light, var(--border-medium)); box-sizing:border-box; padding:0; max-width:100%; overflow-x:clip;
  color:var(--menu-text, var(--text-color)); font-size:var(--small-font-size, 0.8125rem); }
.base-menu { display:flex; flex-direction:column; gap:2px; }
.base-note-popover { display:flex; flex-direction:column; gap:6px; max-height:min(70vh, 640px); min-height:0; }
.base-note-header { display:flex; align-items:center; gap:6px; padding-bottom:6px; border-bottom:1px solid var(--base-border); }
.base-note-title { flex:1 1 auto; min-width:0; height:30px; box-sizing:border-box; padding:0 6px; border:1px solid transparent; border-radius:var(--control-radius, var(--radius-sm));
  background:transparent; color:var(--text-color); font:inherit; font-size:var(--normal-font-size, 0.9375rem); font-weight:var(--font-semi-bold, 600); outline:none; }
.base-note-title:hover { border-color:var(--control-border, var(--border-medium)); }
.base-note-title:focus { border-color:var(--control-focus-border, var(--accent-color)); background:var(--control-bg, var(--container-color-alt)); }
.base-note-title[aria-invalid] { border-color:var(--control-invalid-border, var(--danger)); }
.base-note-open { flex:0 0 auto; color:var(--text-secondary); }
.base-note-message { margin:0; padding:0 6px; color:var(--warning-color, var(--color-orange)); font-size:var(--smaller-font-size, 0.75rem); user-select:text; }
.base-note-notice { margin:0; padding:6px 8px; border-radius:var(--radius-sm); background:var(--container-color-alt, var(--hover-bg)); color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-note-message.is-conflict { color:var(--negative-color, var(--danger)); }
.base-note-conflict { display:flex; flex-direction:column; gap:6px; }
.base-note-actions { display:flex; flex-wrap:wrap; gap:6px; padding:0 6px; }
.base-note-action { height:26px; padding:0 10px; border:1px solid var(--control-border, var(--border-medium)); border-radius:var(--control-radius, var(--radius-sm));
  background:var(--control-bg, var(--container-color-alt)); color:var(--control-text, var(--text-color)); font:inherit; cursor:pointer; }
.base-note-action:hover { background:var(--hover-bg); }
.base-note-action:focus-visible { outline:none; border-color:var(--control-focus-border, var(--accent-color)); }
.base-note-editor { flex:1 1 auto; min-height:180px; overflow:auto; }
.base-menu-search.search-field { flex:0 0 auto; margin:0 0 4px; }
.base-menu-empty { padding:12px 8px; color:var(--text-secondary); text-align:center; }
.base-menu-section { display:flex; flex-direction:column; gap:1px; }
.base-properties-list { max-height:min(600px, 75vh); overflow:auto; }
.base-menu-section-title { padding:6px 8px 2px; color:var(--text-color); font-weight:var(--font-semi-bold, 600); }
.base-menu-separator { height:1px; margin:4px 2px; background:var(--base-border); }
.base-menu-row { display:flex; align-items:center; gap:2px; border-radius:var(--radius-sm); }
.base-menu-row.is-active, .base-menu-row:hover { background:var(--menu-hover-bg, var(--hover-bg)); }
.base-menu-row[data-drop-target] { box-shadow:inset 0 2px 0 var(--accent-color); }
.base-menu-row.is-hidden .base-menu-item-label, .base-menu-row.is-hidden .base-icon { color:var(--text-tertiary, var(--text-secondary)); }
.base-menu-item { display:flex; align-items:center; gap:8px; flex:1; min-width:0; min-height:28px; padding:0 8px; border:0; border-radius:var(--radius-sm);
  background:transparent; color:inherit; font:inherit; text-align:left; cursor:pointer; }
.base-menu-row .base-menu-item:hover { background:transparent; }
.base-menu-item:hover { background:var(--menu-hover-bg, var(--hover-bg)); }
.base-menu-item:disabled { opacity:.45; cursor:default; background:transparent; }
.base-menu-item.is-danger { color:var(--negative-color, var(--danger)); }
.base-menu-item .base-icon { color:var(--text-secondary); }
.base-menu-item-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-menu-header { display:flex; align-items:center; gap:4px; padding:2px 2px 4px; border-bottom:1px solid var(--base-border); margin-bottom:4px; }
.base-menu-title { font-weight:var(--font-semi-bold, 600); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.base-icon-button { display:inline-flex; align-items:center; justify-content:center; flex:0 0 auto; width:26px; height:26px; border:0; border-radius:var(--radius-sm);
  background:transparent; color:var(--text-secondary); cursor:pointer; }
.base-icon-button:hover { background:var(--hover-bg); color:var(--text-color); }
.base-icon-button:disabled { opacity:.35; cursor:default; background:transparent; }
.base-icon-button.is-back .base-icon { transform:rotate(180deg); }
.base-option { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; padding:2px 8px; }
.base-option.is-stacked { flex-direction:column; align-items:stretch; }
.base-option-label { min-width:0; overflow:hidden; text-overflow:ellipsis; color:var(--text-color); white-space:nowrap; }
.base-option-input { flex:0 1 130px; width:130px; min-width:72px; height:26px; box-sizing:border-box; padding:0 8px; border:1px solid var(--control-border, var(--border-medium)); border-radius:var(--control-radius, var(--radius-sm));
  background:var(--control-bg, var(--container-color-alt)); color:var(--control-text, var(--text-color)); font:inherit; outline:none; }
.base-option-input:focus { border-color:var(--control-focus-border, var(--accent-color)); }
.base-option-input[aria-invalid] { border-color:var(--control-invalid-border, var(--danger)); }
.base-results-menu .base-option { flex-direction:column; align-items:stretch; }
.base-results-menu .base-option-input { width:100%; }
.base-option-error { padding:0 8px 4px; color:var(--negative-color, var(--danger)); font-size:var(--smaller-font-size, 0.75rem); }
.base-option-slider { display:flex; flex:0 1 auto; align-items:center; gap:6px; min-width:0; }
.base-option-slider input { flex:0 1 100px; width:100px; min-width:56px; accent-color:var(--accent-color); }
.base-option-value { min-width:28px; text-align:right; color:var(--text-secondary); font-variant-numeric:tabular-nums; }
.base-toggle { accent-color:var(--accent-color); }
.base-formula-input { width:100%; box-sizing:border-box; padding:6px 8px; border:1px solid var(--control-border, var(--border-medium)); border-radius:var(--control-radius, var(--radius-sm));
  background:var(--control-bg, var(--container-color-alt)); color:var(--text-color); font-family:var(--mono-font, monospace); font-size:var(--smaller-font-size, 0.75rem); resize:vertical; outline:none; }
.base-formula { position:relative; display:flex; flex-direction:column; gap:4px; }
.base-formula-input[aria-invalid="true"] { border-color:var(--negative-color, var(--danger, #e5484d)); }
.base-formula-suggestions { position:absolute; z-index:5; top:calc(100% - 2px); left:0; right:0; max-height:220px; margin:0; padding:4px; list-style:none; overflow:auto;
  border:1px solid var(--base-border); border-radius:var(--radius-sm); background:var(--surface-color); box-shadow:var(--shadow-md, 0 6px 20px rgba(0,0,0,0.14)); }
.base-formula-suggestion { display:grid; grid-template-columns:auto minmax(0, 1fr); column-gap:8px; align-items:baseline; padding:3px 6px; border-radius:4px; cursor:pointer; }
.base-formula-suggestion.is-active { background:var(--hover-bg); }
.base-link-suggestions { position:fixed; inset:auto; margin:0; max-height:240px; max-width:420px; padding:4px; list-style:none; overflow:auto; z-index:20;
  border:1px solid var(--base-border); border-radius:var(--radius-sm); background:var(--surface-color); color:var(--text-color); box-shadow:var(--shadow-md, 0 6px 20px rgba(0,0,0,0.14)); }
.base-link-suggestion { display:flex; flex-direction:column; padding:4px 8px; border-radius:4px; cursor:pointer; min-width:0; }
.base-link-suggestion.is-active { background:var(--hover-bg); }
.base-link-suggestion-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:var(--small-font-size, 0.8125rem); }
.base-link-suggestion-folder { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-formula-suggestion-label { font-family:var(--mono-font, monospace); font-size:var(--small-font-size, 0.8125rem); color:var(--text-color); }
.base-formula-suggestion-detail { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text-secondary); font-family:var(--mono-font, monospace); font-size:var(--smaller-font-size, 0.75rem); }
.base-formula-suggestion-description { grid-column:1 / -1; color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); white-space:normal; }
.base-formula-signature { display:flex; flex-direction:column; gap:2px; padding:4px 6px; border-radius:var(--radius-sm); background:var(--container-color-alt); font-size:var(--smaller-font-size, 0.75rem); color:var(--text-secondary); }
.base-formula-signature code { font-family:var(--mono-font, monospace); color:var(--text-color); }
.base-formula-signature .is-current { font-weight:var(--font-semi-bold, 600); color:var(--accent-color); }
.base-formula-signature-description { display:block; }
.base-formula-problem { color:var(--negative-color, var(--danger, #e5484d)); font-size:var(--smaller-font-size, 0.75rem); }
.base-formula-valid { color:var(--text-secondary); font-size:var(--smaller-font-size, 0.75rem); }
.base-picker { display:inline-flex; align-items:center; gap:4px; height:28px; min-width:0; padding:0 6px 0 8px; border:0; border-radius:var(--radius-sm); background:transparent;
  color:var(--text-color); font:inherit; cursor:pointer; white-space:nowrap; }
.base-picker:hover { background:var(--hover-bg); }
.base-picker:disabled { cursor:default; opacity:.6; }
.base-picker.is-placeholder .base-picker-label { color:var(--text-tertiary, var(--text-secondary)); }
.base-picker-label { overflow:hidden; text-overflow:ellipsis; }
.base-picker-chevron { color:var(--text-tertiary, var(--text-secondary)); }
.base-picker-group { display:flex; align-items:center; flex:1; min-width:0; border:1px solid var(--base-border); border-radius:var(--radius-sm); background:var(--container-color-alt); }
.base-picker-group > .base-picker:first-child { flex:1; justify-content:flex-start; }
.base-picker-group > .base-picker + .base-picker { border-left:1px solid var(--base-border); border-radius:0 var(--radius-sm) var(--radius-sm) 0; }
.base-sort-menu .base-sort-row, .base-group-menu .base-sort-row { display:flex; align-items:center; gap:4px; padding:2px 4px; }
.base-sort-row[data-drop-target] { box-shadow:inset 0 2px 0 var(--accent-color); }
.base-grip { display:flex; color:var(--text-tertiary, var(--text-secondary)); cursor:grab; }
.base-filter-section-header { display:flex; align-items:center; gap:6px; width:100%; height:32px; padding:0 6px; border:0; border-radius:var(--radius-sm); background:transparent;
  color:var(--text-color); font:inherit; font-weight:var(--font-semi-bold, 600); cursor:pointer; }
.base-filter-section-header:hover { background:var(--hover-bg); }
.base-filter-section + .base-filter-section { border-top:1px solid var(--base-border); margin-top:2px; padding-top:2px; }
.base-badge { display:inline-flex; align-items:center; justify-content:center; min-width:16px; height:16px; padding:0 4px; border-radius:4px; background:var(--container-color-alt);
  color:var(--text-secondary); font-size:var(--smaller-font-size, 0.6875rem); font-weight:400; }
.base-filter-group { display:flex; flex-direction:column; gap:4px; padding:4px 4px 6px; }
.base-filter-group.is-nested { margin:2px 0 2px 0; border:1px solid var(--base-border); border-radius:var(--radius-sm); background:var(--container-color, transparent); }
.base-filter-group-header { display:flex; align-items:center; justify-content:space-between; }
.base-filter-row { display:flex; align-items:center; gap:4px; }
.base-filter-conjunction { flex:0 0 44px; text-align:right; padding-right:4px; color:var(--text-secondary); }
.base-filter-fields { display:flex; align-items:center; flex:1; min-width:0; height:30px; border:1px solid var(--base-border); border-radius:var(--radius-sm); background:var(--container-color-alt); }
.base-filter-fields > .base-picker { flex:0 1 auto; }
.base-filter-fields > * + * { border-left:1px solid var(--base-border) !important; border-radius:0; }
.base-filter-value, .base-filter-advanced { flex:1; min-width:0; height:100%; box-sizing:border-box; padding:0 8px; border:0; outline:none; background:transparent; color:var(--text-color); font:inherit; }
.base-filter-advanced { font-family:var(--mono-font, monospace); font-size:var(--smaller-font-size, 0.75rem); }
.base-filter-actions { display:flex; gap:4px; padding-left:48px; }
.base-filter-actions .base-menu-item { flex:0 0 auto; color:var(--text-secondary); }

/* Properties panel: Filters tab */
.base-filter-panel { --base-border:var(--border-light, var(--border-medium)); display:flex; flex-direction:column; gap:8px; box-sizing:border-box; padding:8px 10px 12px;
  color:var(--text-color); font-size:var(--small-font-size, 0.8125rem); }
.base-filter-panel-header { display:flex; align-items:center; gap:8px; min-width:0; }
.base-filter-panel-view { flex:0 1 auto; min-width:0; font-weight:var(--font-medium, 500); }
.base-filter-panel-count { flex:0 0 auto; margin-left:auto; color:var(--text-tertiary, var(--text-secondary)); font-size:var(--smaller-font-size, 0.75rem); }
.base-filter-panel-error { margin:0; color:var(--negative-color, var(--danger)); font-size:var(--smaller-font-size, 0.75rem); user-select:text; }
.base-filter-panel-empty { margin:0; color:var(--text-secondary); }
.base-filter-panel .base-filter-section { border-top:1px solid var(--base-border); padding-top:6px; }
.base-filter-panel-title { display:flex; align-items:center; gap:6px; margin:0 0 2px; padding:0 4px; font-size:var(--smaller-font-size, 0.75rem); font-weight:var(--font-semi-bold, 600);
  color:var(--text-secondary); text-transform:none; }
.base-filter-panel .base-filter-group { padding:2px 0 4px; }
.base-filter-panel .base-filter-row { flex-wrap:wrap; align-items:flex-start; }
.base-filter-panel .base-filter-conjunction { flex:0 0 100%; text-align:left; padding:0 4px; font-size:var(--smaller-font-size, 0.75rem); }
.base-filter-panel .base-filter-fields { flex:1 1 0; flex-wrap:wrap; height:auto; min-height:30px; }
.base-filter-panel .base-filter-fields > * { min-height:28px; }
.base-filter-panel .base-filter-fields > .base-filter-value { flex:1 1 100%; border-left:0 !important; border-top:1px solid var(--base-border); }
.base-filter-panel .base-filter-advanced { min-height:28px; white-space:normal; }
.base-filter-panel .base-filter-actions { flex-wrap:wrap; padding-left:0; }
` + maplibreCss

export default css

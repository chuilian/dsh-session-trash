/**
 * `dsh-session-trash` — browser half.
 *
 * Loaded by DSH's client module system, which serves this file at
 * `/plugins/dsh-session-trash/client.js` and executes the `load({id, factory})`
 * call below. The factory body runs lazily on first materialization, so the
 * module registers a factory and nothing here runs at parse time.
 *
 * The bundle is hand-written in DSH's lazy-CJS dialect rather than produced by a
 * bundler, which keeps the plugin dependency-free and reviewable:
 *
 * - `require` resolves only the frozen platform table (React, the store, the
 *   component primitives). Those are exactly the specifiers used below.
 * - The module exports `apply` (the Cordis plugin body) and `inject`.
 *   `inject` is deliberately `[]`: services are acquired reactively inside
 *   `apply` with `ctx.inject`, so this entry can never leave the page boot
 *   waiting on a service it names, and a deployment missing an optional service
 *   degrades instead of failing the whole GUI's boot audit.
 *
 * Surface it contributes:
 *
 * | Slot | Purpose |
 * |---|---|
 * | `sidebar.workspaces.session.menu.item` | 删除 (order 500), 批量删除 (order 600) |
 * | `shell.overlay` | the single-step confirm dialog and the undo notice |
 * | `sidebar.panellist.actions` | the 回收站 row inside the sidebar 更多 menu |
 * | `conversation.view` | the 进行中 View page beside 对话 and 轨迹 |
 * | `main` (keyed) | the 回收站 page |
 *
 * The recycle bin lives in the sidebar's 更多 menu instead of the panel list:
 * `sidebar.panellist` would draw a permanent row next to 插件/记忆系统, while
 * `sidebar.panellist.actions` is the slot the shell renders as the menu's rows.
 * The panel itself stays a keyed `main` entry, so `layout.selectPanel` still
 * opens it and the shell still shows it in the main area.
 *
 * @module dsh-session-trash/client
 */

window.__ModuleLoader__.load({
  id: "dsh-session-trash",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const primitives = require("@deepseek-ai/dsh-client-ui-primitives");
    const clientStore = require("@deepseek-ai/dsh-client-store");

    const h = React.createElement;
    const { useState, useEffect, useMemo, useRef } = React;
    const {
      MenuItemButton,
      Modal,
      Button,
      Checkbox,
      Tooltip,
      Toast,
      Tag,
      IconTrashOutlineRegular,
      IconUnarchiveOutlineRegular,
      IconRefreshOutlineRegular,
      IconLoadingOutlineRegular,
      IconCheckOutlineRegular,
      IconWarningOutlineRegular,
      IconFlatListOutlineRegular,
      IconCloseOutlineRegular,
      IconSearchOutlineRegular,
      IconFolderOpenOutlineRegular,
      IconFolderCloseRegular,
      IconChevronDownOutlineRegular,
      IconChevronRightOutlineRegular,
      IconChevronUpOutlineRegular,
      IconChecklistOutlineRegular
    } = primitives;

    /**
     * Stylesheet for this plugin's surfaces.
     *
     * Injected at materialization, attributed with `data-plugin` so DSH's module
     * system can retire it when the plugin unloads, and keyed with
     * `data-plugin-css` so a re-materialization cannot double-inject. Every colour
     * comes from a `--dsw-*` design token, so the panel follows the app's theme
     * (including dark mode) instead of pinning its own palette.
     */
    const CSS = `
.dsh-trash-panel { display: flex; flex-direction: column; gap: 12px; padding: 16px 20px; overflow-y: auto; height: 100%; box-sizing: border-box; }
.dsh-trash-panelHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dsh-trash-panelHead h2 { margin: 0; font-size: 15px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-trash-panelActions { display: flex; align-items: center; gap: 4px; }
.dsh-trash-stats { margin: 0; font-size: var(--dsw-font-xs-13); color: var(--dsw-alias-label-tertiary); }
.dsh-trash-muted { color: var(--dsw-alias-label-tertiary); font-size: var(--dsw-font-xs-13); }
.dsh-trash-error { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: var(--dsw-font-xs-13); }
.dsh-trash-warning { margin: 0; color: var(--dsw-alias-state-warn-primary); font-size: var(--dsw-font-xs-13); }
.dsh-trash-danger { color: var(--dsw-alias-state-error-primary); }
/* The dialog's primary destructive action: a confident, filled CTA. Theme-aware
 * tokens keep the label legible in both light and dark mode. */
.dsh-trash-deleteCta:not(:disabled) { border-color: transparent; background: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-primary-foreground, #fff); font-weight: 600; }
@media (hover: hover) { .dsh-trash-deleteCta:not(:disabled):hover { background: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-primary-foreground, #fff); filter: brightness(1.1); } }
.dsh-trash-deleteCta:disabled { opacity: 0.45; }
/* Bulk-action toolbar: a soft inset tray with a separated live counter. */
.dsh-trash-bulk { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 7px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-2); }
.dsh-trash-bulk > button { flex: none; }
.dsh-trash-bulkCount { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); font-size: var(--dsw-font-xs-13); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-trash-bulkCount[data-active="true"] { background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-foreground, #fff); font-weight: 600; }
.dsh-trash-searchWrap { position: relative; display: flex; align-items: center; }
.dsh-trash-searchIcon { position: absolute; left: 11px; display: flex; align-items: center; color: var(--dsw-alias-label-tertiary); pointer-events: none; }
.dsh-trash-searchWrap .dsh-trash-search { padding-left: 34px; }
.dsh-trash-search { width: 100%; box-sizing: border-box; padding: 9px 12px; border-radius: var(--dsw-radius-lg); border: 1px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.4; transition: border-color 120ms, box-shadow 120ms; }
.dsh-trash-search::placeholder { color: var(--dsw-alias-label-tertiary); }
@media (hover: hover) { .dsh-trash-search:hover { border-color: var(--dsw-alias-border-l4); } }
.dsh-trash-search:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px var(--dsw-alias-interactive-bg-hover); }
.dsh-trash-search:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
/*
 * The host Modal has no height cap: with a long batch picker it grows past the
 * viewport, pushing the title off the top and the buttons off the bottom, and
 * its overflow:hidden leaves no way to scroll the clipped middle. These two
 * classes hook the Modal className/contentClassName seams so the dialog
 * fits the screen and only the session list scrolls. The footer is a sibling
 * of the content wrapper in the host structure, so it stays pinned.
 */
.dsh-trash-dialog { width: min(600px, 100%); max-height: calc(100vh - 48px); max-height: calc(100dvh - 48px); padding: 0; }
.dsh-trash-dialogContent { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
/* Tint the host-rendered header/description without rebuilding them. */
.dsh-trash-dialogContent > div:first-child { padding-bottom: 4px; }
.dsh-trash-dialogContent > div:first-child h2 { font-size: 18px; font-weight: 650; letter-spacing: -0.01em; color: var(--dsw-alias-label-primary); }
.dsh-trash-dialogContent > p { color: var(--dsw-alias-label-tertiary); line-height: 1.6; }
.dsh-trash-dialogContent > div:last-child > p { flex: none; color: var(--dsw-alias-label-secondary); line-height: 1.6; }
/*
 * The Modal body is the content wrapper's last div (header and description
 * come first); the footer is a sibling of the wrapper, so it stays pinned.
 * Inside the body, only the session groups scroll — the search box, the bulk
 * controls and the consequence summary stay visible, as do the dialog title
 * and the delete/cancel buttons. The body's own inner padding keeps the
 * scrolling list clear of the edges; these children only own their spacing.
 */
.dsh-trash-dialogContent > div:last-child { flex: 1 1 auto; min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: 12px; }
.dsh-trash-dialogContent > div:last-child > .dsh-trash-groups { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-right: 4px; margin-right: -4px; }
.dsh-trash-dialogContent > div:last-child > .dsh-trash-searchWrap, .dsh-trash-dialogContent > div:last-child > .dsh-trash-bulk, .dsh-trash-dialogContent > div:last-child > .dsh-trash-summary { flex: none; }
.dsh-trash-dialogContent > div:first-child, .dsh-trash-dialogContent > p { flex: none; }
.dsh-trash-groups { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.dsh-trash-group { display: flex; flex-direction: column; gap: 3px; padding: 5px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.dsh-trash-groupHead { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); position: sticky; top: 0; z-index: 1; }
.dsh-trash-groupToggle { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; transition: background 120ms, color 120ms; }
@media (hover: hover) { .dsh-trash-groupToggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.dsh-trash-groupToggle:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
.dsh-trash-groupIcon { display: inline-flex; align-items: center; color: var(--dsw-alias-brand-primary); flex: none; }
.dsh-trash-groupPath { font-size: 12px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; min-width: 0; }
.dsh-trash-groupCount { margin-left: auto; flex: none; padding: 1px 9px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-trash-list { list-style: none; margin: 0; padding: 0 2px 2px; display: flex; flex-direction: column; gap: 1px; }
.dsh-trash-row { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 6px 10px; border-radius: var(--dsw-radius-md); border: 1px solid transparent; transition: background 120ms, border-color 120ms; }
/* A selected row reads as a whole card, not just a ticked box. */
.dsh-trash-row:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-border-l2); }
.dsh-trash-row:has(input:checked) { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-brand-primary); }
.dsh-trash-rowMeta { display: flex; align-items: center; gap: 6px; margin-left: auto; flex-wrap: wrap; justify-content: flex-end; }
.dsh-trash-rowActions { display: flex; align-items: center; gap: 2px; }
.dsh-trash-iconButton { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dsh-trash-iconButton:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsh-trash-iconButton:disabled { opacity: 0.5; cursor: default; }
.dsh-trash-iconButton:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
.dsh-trash-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 44px 0; color: var(--dsw-alias-label-tertiary); text-align: center; }
.dsh-trash-empty p { margin: 0; }
.dsh-trash-summary { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-2); }
.dsh-trash-summary p { margin: 0; font-size: 13px; color: var(--dsw-alias-label-secondary); line-height: 1.6; word-break: break-all; }
.dsh-trash-summary p.dsh-trash-warning { display: flex; align-items: flex-start; gap: 7px; padding: 8px 10px; border: 1px solid var(--dsw-alias-state-warn-primary); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.dsh-trash-summary p.dsh-trash-warning svg { flex: none; margin-top: 2px; color: var(--dsw-alias-state-warn-primary); }
.dsh-trash-activity { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: var(--dsw-font-xs-13); color: var(--dsw-alias-label-secondary); }
.dsh-trash-activity li { display: flex; gap: 8px; }
.dsh-trash-activityKind { color: var(--dsw-alias-label-tertiary); min-width: 64px; }
.dsh-trash-log { color: var(--dsw-alias-label-tertiary); font-size: var(--dsw-font-xs-13); }
.dsh-trash-log summary { cursor: pointer; }
.dsh-trash-log ul { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-variant-numeric: tabular-nums; }
.dsh-trash-moreLabel { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-trash-moreTitle { overflow-wrap: anywhere; white-space: normal; min-width: 0; }
.dsh-trash-moreCheck { flex: none; margin-left: auto; }
.dsh-trash-viewerHead { display: flex; align-items: baseline; gap: 8px; padding: 2px 2px 0; }
.dsh-trash-viewerHeadTitle { font-size: 14px; font-weight: 650; color: var(--dsw-alias-label-primary); }
.dsh-trash-viewerHeadCount { margin-left: auto; flex: none; padding: 1px 8px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dsh-trash-viewerScopes { display: flex; flex-wrap: wrap; gap: 6px; }
.dsh-trash-viewerScope { padding: 4px 11px; border: 1px solid var(--dsw-alias-border-l3); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 13px; cursor: pointer; }
.dsh-trash-viewerScope:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-trash-viewerScope[aria-pressed="true"] { border-color: transparent; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsh-trash-viewerScope:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
.dsh-trash-viewerDivider { height: 1px; margin: 2px 0; background: var(--dsw-alias-border-l3); }
.dsh-trash-viewerBody { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 14px; }
.dsh-trash-viewerList { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.dsh-trash-now { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 30px; padding: 0 9px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 13px; font-variant-numeric: tabular-nums; }
.dsh-trash-now:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsh-trash-now[aria-expanded="true"] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsh-trash-now:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
.dsh-trash-nowLabel { font-size: 13px; line-height: 1; }
.dsh-trash-nowCount { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; padding: 0 3px; box-sizing: border-box; border-radius: 999px; background: var(--dsw-alias-state-warn-primary, #9a6400); color: #fff; font-size: 10px; line-height: 16px; font-weight: 600; text-align: center; font-variant-numeric: tabular-nums; }
.dsh-trash-nowScrim { position: fixed; inset: 0; z-index: 60; }
.dsh-trash-nowPanel { position: fixed; z-index: 61; display: flex; flex-direction: column; gap: 10px; width: 390px; max-width: calc(100vw - 48px); max-height: 66vh; padding: 14px; box-sizing: border-box; overflow: hidden; background: var(--dsw-alias-bg-layer-1, #fff); border: 1px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.22); }
.dsh-trash-nowPanel .dsh-trash-viewerBody { overflow-y: auto; }
.dsh-trash-viewPage { display: flex; flex-direction: column; gap: 12px; height: 100%; padding: 18px 22px; box-sizing: border-box; overflow-y: auto; }
.dsh-trash-viewPageHead { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; }
.dsh-trash-viewPageTitle { margin: 0; font-size: 16px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-trash-viewPageHint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dsh-trash-viewerGroup { display: flex; flex-direction: column; gap: 4px; }
.dsh-trash-viewerGroupHead { display: flex; flex-direction: column; gap: 1px; padding: 4px 10px 2px; }
.dsh-trash-viewerGroupHeadTop { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-trash-viewerGroupName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 650; color: var(--dsw-alias-label-secondary); }
.dsh-trash-viewerGroupPath { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.dsh-trash-viewerGroupCount { margin-left: auto; flex: none; padding: 0 7px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 17px; font-variant-numeric: tabular-nums; }
.dsh-trash-viewerRow { display: flex; align-items: center; gap: 9px; width: 100%; padding: 9px 10px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.4; text-align: left; cursor: pointer; }
.dsh-trash-viewerRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-trash-viewerRow[data-current] { background: var(--dsw-alias-interactive-bg-hover); font-weight: 600; }
.dsh-trash-viewerRow:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: -1px; }
.dsh-trash-viewerDot { flex: none; width: 8px; height: 8px; border-radius: 999px; background: var(--dsw-alias-label-tertiary); }
.dsh-trash-viewerDot[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary, #b7791f); }
.dsh-trash-viewerDot[data-tone="success"] { background: var(--dsw-alias-state-success-primary, #1a7f37); }
.dsh-trash-viewerDot[data-tone="accent"] { background: var(--dsw-alias-interactive-accent, #2b6cb0); }
.dsh-trash-viewerRowTitle { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-trash-viewerBadge { flex: none; padding: 1px 8px; border-radius: 999px; font-size: 12px; line-height: 1.5; font-weight: 500; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); font-variant-numeric: tabular-nums; }
.dsh-trash-viewerBadge[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary, #b7791f); background: var(--dsw-alias-state-warn-bg, rgba(183, 121, 31, 0.13)); }
.dsh-trash-viewerBadge[data-tone="success"] { color: var(--dsw-alias-state-success-primary, #1a7f37); background: var(--dsw-alias-state-success-bg, rgba(26, 127, 55, 0.13)); }
.dsh-trash-viewerBadge[data-tone="accent"] { color: var(--dsw-alias-interactive-accent, #2b6cb0); background: var(--dsw-alias-interactive-bg-hover); }
.dsh-trash-viewerEmpty { display: flex; flex-direction: column; gap: 4px; padding: 28px 4px; color: var(--dsw-alias-label-tertiary); text-align: center; }
.dsh-trash-viewerEmpty p { margin: 0; font-size: 14px; }
.dsh-trash-viewerEmptyHint { font-size: 12px; }

/* ==========================================================================
 * Batch-picker redesign — a calm, focused "review before you delete" surface.
 * Palette comes from the host design tokens with one accent (the DeepSeek blue
 * primitive) reused for progress, selection and navigation. No hard-coded hex:
 * accents use color-mix so they adapt to light and dark themes automatically.
 * ========================================================================== */
:root { --dsh-trash-accent: var(--dsw-static-deepseek-450, #5686fe); }
.dsh-trash-accentSoft { background: color-mix(in srgb, var(--dsh-trash-accent) 12%, transparent); }
/* Overview: a compact progress card that reads at a glance. */
.dsh-trash-overview { display: flex; align-items: center; gap: 14px; flex: none; padding: 13px 15px; border: 1px solid color-mix(in srgb, var(--dsh-trash-accent) 26%, transparent); border-radius: var(--dsw-radius-lg); background: linear-gradient(120deg, color-mix(in srgb, var(--dsh-trash-accent) 8%, transparent), transparent 70%); }
.dsh-trash-overviewRing { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; background: conic-gradient(var(--dsh-trash-accent) calc(var(--pct) * 1%), var(--dsw-alias-interactive-bg-hover) 0); display: flex; align-items: center; justify-content: center; }
.dsh-trash-overviewRing::after { content: ""; position: absolute; inset: 5px; border-radius: 50%; background: var(--dsw-alias-bg-layer-2); }
.dsh-trash-overviewRing span { position: relative; z-index: 1; font-size: 12px; font-weight: 700; color: var(--dsh-trash-accent); font-variant-numeric: tabular-nums; }
.dsh-trash-overviewBody { flex: 1; min-width: 0; }
.dsh-trash-overviewTop { display: flex; align-items: baseline; gap: 7px; }
.dsh-trash-overviewNum { font-size: 22px; font-weight: 750; letter-spacing: -0.02em; line-height: 1.1; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; }
.dsh-trash-overviewLabel { font-size: 13px; color: var(--dsw-alias-label-secondary); }
.dsh-trash-overviewMeta { margin-top: 3px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dsh-trash-overviewBar { margin-top: 8px; height: 5px; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); overflow: hidden; }
.dsh-trash-overviewBar i { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--dsh-trash-accent), color-mix(in srgb, var(--dsh-trash-accent) 65%, white)); transition: width 180ms ease; }
/* Toolbar: icon buttons with a clear selected-first action. */
.dsh-trash-bulk { gap: 4px; padding: 6px; }
.dsh-trash-bulk .dsh-trash-tool { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12.5px; cursor: pointer; transition: background 120ms, color 120ms; }
@media (hover: hover) { .dsh-trash-bulk .dsh-trash-tool:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.dsh-trash-bulk .dsh-trash-tool[data-active="true"] { color: var(--dsh-trash-accent); background: color-mix(in srgb, var(--dsh-trash-accent) 12%, transparent); font-weight: 600; }
.dsh-trash-bulk .dsh-trash-tool:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color); outline-offset: 1px; }
.dsh-trash-bulk .dsh-trash-bulkCount { margin-left: auto; }
.dsh-trash-bulk .dsh-trash-bulkCount[data-active="true"] { background: var(--dsh-trash-accent); color: #fff; font-weight: 600; }
/* Group cards: two-line heading (name + path) with a selection rail.
 * Groups must NOT shrink: the scroll container is a flex column, so without
 * flex:none each card is squeezed to a sliver and its rows clip/overlap.
 * Keep overflow visible too — overflow:hidden would break the sticky heads
 * and clip that same content; round the rail's left edge instead. */
.dsh-trash-group { flex: none; position: relative; padding: 0; }
.dsh-trash-group::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; border-radius: var(--dsw-radius-lg) 0 0 var(--dsw-radius-lg); background: var(--dsh-trash-accent); opacity: 0.5; pointer-events: none; }
.dsh-trash-groupHead { gap: 9px; padding: 9px 12px; border-radius: 0; }
.dsh-trash-groupIcon { color: var(--dsh-trash-accent); }
.dsh-trash-groupNames { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.dsh-trash-groupName { font-size: 13.5px; font-weight: 650; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-trash-groupPath { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-trash-groupCount { background: color-mix(in srgb, var(--dsh-trash-accent) 12%, transparent); color: var(--dsh-trash-accent); font-weight: 600; }
.dsh-trash-list { padding: 5px; gap: 2px; }
.dsh-trash-row { min-height: 40px; padding: 6px 10px 6px 30px; border-radius: var(--dsw-radius-sm); }
.dsh-trash-row:has(input:checked) { background: color-mix(in srgb, var(--dsh-trash-accent) 8%, transparent); border-color: color-mix(in srgb, var(--dsh-trash-accent) 26%, transparent); }
.dsh-trash-row input[type="checkbox"] { accent-color: var(--dsh-trash-accent); }
.dsh-trash-rowMeta .dsh-trash-chip { font-size: 11px; }
`;

    /** Install {@link CSS} once per document. */
    function injectStyles() {
      if (typeof document === "undefined") return;
      const tagId = "dsh-session-trash/styles.css";
      if (document.querySelector(`style[data-plugin-css="${tagId}"]`) !== null) return;
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-session-trash";
      tag.dataset.pluginCss = tagId;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    injectStyles();

    /** Dictionary namespace owned by this plugin. */
    const NS = "sessionTrash";
    /** The id shared by the sidebar entry and the main panel it opens. */
    const PANEL_ID = "session-trash";
    /** Host route prefix. */
    const ROUTE = "/session-trash";
    /** Menu order: after archive (400), so the destructive action is last. */
    const ORDER_SINGLE = 500;
    /** Menu order for the batch entry. */
    const ORDER_BATCH = 600;
    /**
     * Slot order for the 更多 menu row.
     *
     * The shell renders a list slot by sorting its entries on `order` alone
     * (`priority` only decides registration order, never the rendered order).
     * The shell's own rows (浏览更多插件 / 创建你的插件) register without an
     * order, so they land on 0 — a negative order puts the recycle bin above
     * them, and the two rows keep the old sidebar sequence.
     */
    const MORE_MENU_ORDER = -20;
    /** Slot order of the 「进行中」 button in the Session header's utility row. */
    const VIEWER_BUTTON_ORDER = 40;
    /**
     * The activity window the viewer opens on.
     *
     * The user chose two hours: "进行中" reads as "still warm", and one turn
     * ends long before that. The panel's scope chips change it per visit.
     */
    const VIEWER_DEFAULT_SCOPE = "2h";
    /**
     * The scopes the viewer offers, in chip order — widest first.
     *
     * The user trimmed this to three: 2 hours / today / yesterday. "all"
     * remains an internal-only sentinel (used to count attention across every
     * session and to disable the window in pure helpers); it has no chip.
     */
    const VIEWER_SCOPES = ["2h", "today", "yesterday"];
    /** How often the viewer re-evaluates the clock-driven window and labels. */
    const VIEWER_TICK_MS = 30000;
    /**
     * Where the "already opened by the user" marks live, in the browser's own
     * storage. A row the user has never clicked must not disappear just because
     * it aged out of the window — that would hide the very conversation they
     * still owe a look. Persisted so a restart does not make every session look
     * unopened again.
     */
    const VIEWER_SEEN_KEY = "dsh-session-trash.viewer.seen";
    /** How long to wait for a session to leave memory after the user navigates away. */
    const RELEASE_WAIT_MS = 8000;
    /**
     * Batch size assumed before the host has said otherwise.
     *
     * The host reports its real cap in the preflight answer; this is only the
     * chunk size used to *ask*, and matching the host default keeps the common
     * case to a single request.
     */
    const DEFAULT_MAX_BATCH = 100;
    /**
     * Total delete time above which the notice explains where the time went.
     *
     * A consented forced delete no longer waits this long (the host probes for
     * `FORCE_RELEASE_PROBE_MS` instead), so anything crossing this line is a real
     * signal: a slow stop, a big directory, or a second thing slowing the host down.
     */
    const SLOW_DELETE_MS = 1500;
    /**
     * How long the dialog stays on plain "working" before it says what it is doing.
     *
     * A spinner that never changes tells the user nothing about the few seconds
     * they are now expected to wait; naming the steps does.
     */
    const PENDING_HINT_MS = 700;

    //#region pure helpers (exported for tests)

    /**
     * Human byte size, matching the panel's compact style.
     * @param {number} bytes - size in bytes.
     * @returns {string} display text.
     */
    function formatBytes(bytes) {
      const value = Number(bytes);
      if (!Number.isFinite(value) || value <= 0) return "0 B";
      const units = ["B", "KB", "MB", "GB", "TB"];
      let index = 0;
      let scaled = value;
      while (scaled >= 1024 && index < units.length - 1) {
        scaled /= 1024;
        index += 1;
      }
      const rounded = scaled >= 10 || index === 0 ? Math.round(scaled) : Math.round(scaled * 10) / 10;
      return `${String(rounded)} ${units[index]}`;
    }

    /**
     * Relative age text for a deletion timestamp.
     * @param {number} epochMs - when the item was deleted.
     * @param {number} [now] - reference time.
     * @returns {string} display text.
     */
    function formatAge(epochMs, now = Date.now()) {
      if (!Number.isFinite(epochMs)) return "";
      const seconds = Math.max(0, Math.round((now - epochMs) / 1000));
      if (seconds < 60) return "刚刚";
      const minutes = Math.round(seconds / 60);
      if (minutes < 60) return `${String(minutes)} 分钟前`;
      const hours = Math.round(minutes / 60);
      if (hours < 24) return `${String(hours)} 小时前`;
      const days = Math.round(hours / 24);
      return `${String(days)} 天前`;
    }

    /**
     * Whether a preflight plan can be deleted at all.
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when the session directory was found.
     */
    function isDeletable(plan) {
      return plan?.deletable === true;
    }

    /**
     * Whether a plan describes a session whose files are already gone.
     *
     * The sidebar keeps rendering a session until the client's list drops it, and a
     * session the runtime still holds cannot be dropped (DSH has no dispose-by-id),
     * so a deleted session can linger as a row with nothing behind it. Calling that
     * row "不可删除" reads as a failure of the delete the user just performed; it is
     * really the leftover of one, and it clears when the app restarts.
     *
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when the session is listed but has no files.
     */
    function isGone(plan) {
      return plan?.exists === false || plan?.code === "not-found";
    }

    /**
     * Whether a plan describes a leftover row: the session's files are gone, but
     * the runtime still holds it, so the sidebar keeps drawing a row that has no
     * session behind it.
     *
     * This is the state that was reported as 「已归档且删不掉」: the delete itself
     * worked, and what remained was a row the runtime refused to give up. It is
     * not a blocked delete — it is a residue, and it has its own way out.
     *
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when the session is gone but still held.
     */
    function isResidue(plan) {
      return isGone(plan) === true && plan?.resident === true;
    }

    /**
     * Whether this session might lose something the user cares about.
     *
     * Two things qualify, and only two: work that is running (or a work state
     * that could not be confirmed), and a scheduled task aimed at the session —
     * deleting the session takes those tasks with it. A conversation that has
     * finished, or one the runtime merely keeps in memory so it opens instantly,
     * has neither, and asking about it is what taught the user to click through
     * the dialog without reading it.
     *
     * Whether the dialog opens and which button it shows are two different
     * questions: the scheduled case opens the dialog but keeps the plain delete
     * button, because nothing is running to be stopped (see `needsForce`).
     *
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when the delete has a consequence worth showing.
     */
    function needsConsent(plan) {
      // An unanswered probe is unknown, not idle: that one still asks, because
      // guessing "nothing is running" is exactly the fail-open direction.
      if (plan?.activityKnown === false) return true;
      // `running` is the session list's own answer to "is a turn in flight". It
      // and the activity probe come from different services, so either one
      // answering yes is enough to ask.
      if (plan?.running === true) return true;
      if (liveWorkFamilies(plan).length > 0) return true;
      // A scheduled delivery is removed with the session, and an undo does not
      // bring it back: that is worth a look before it happens.
      return hasScheduledDelivery(plan);
    }

    /**
     * Whether the delete may have to stop something that is running.
     *
     * This is what renames the button to 「强制删除」. A session whose only
     * pending fact is a scheduled task is not stopped — the task is removed —
     * so it keeps the plain 「删除」: the dialog already says what will be lost.
     *
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when work might have to be interrupted.
     */
    function needsForce(plan) {
      if (plan?.activityKnown === false) return true;
      if (plan?.running === true) return true;
      return liveWorkFamilies(plan).length > 0;
    }

    /**
     * Whether the host needs permission to take the session down at all.
     *
     * This — the runtime still holds it, or something is reported about it — is
     * not a question the user has to answer. Releasing a session from the
     * runtime is the plugin's own housekeeping, so the payload says "release it"
     * for every one of these, whether or not a dialog was shown.
     *
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when the host must be told `stopActivity`/`force`.
     */
    function needsRelease(plan) {
      return (
        plan?.resident === true ||
        plan?.activityKnown === false ||
        (Array.isArray(plan?.activity) && plan.activity.length > 0)
      );
    }

    /**
     * Flatten the host's activity families into display rows.
     * @param {Array<object>} activity - activity families.
     * @returns {Array<{kind: string, label: string}>} rows.
     */
    function activityRows(activity) {
      const rows = [];
      for (const family of Array.isArray(activity) ? activity : []) {
        const kind = String(family?.kind ?? "work");
        const items = Array.isArray(family?.items) ? family.items : [];
        if (items.length === 0) {
          rows.push({ kind, label: kind });
          continue;
        }
        for (const item of items) {
          rows.push({ kind, label: String(item?.label ?? item?.title ?? item?.id ?? kind) });
        }
      }
      return rows;
    }

    /**
     * The activity families the host reported for a session.
     * @param {object} plan - one plan from the host.
     * @returns {Array<object>} the families, never null.
     */
    function activityFamilies(plan) {
      return Array.isArray(plan?.activity) ? plan.activity : [];
    }

    /**
     * The activity families that mean work is happening **right now**.
     *
     * The schedule provider contributes a family of its own for every session a
     * scheduled delivery points at, whether or not anything is running at this
     * moment. That is a standing arrangement, not work in progress, and mixing
     * the two is what made a conversation that had long finished still claim
     * that work was under way.
     *
     * @param {object} plan - one plan from the host.
     * @returns {Array<object>} the running-work families.
     */
    function liveWorkFamilies(plan) {
      return activityFamilies(plan).filter((family) => String(family?.kind ?? "") !== "schedule");
    }

    /**
     * How many scheduled deliveries point at this session.
     * @param {object} plan - one plan from the host.
     * @returns {number} the number of scheduled tasks aimed at the session.
     */
    function scheduledDeliveries(plan) {
      let count = 0;
      for (const family of activityFamilies(plan)) {
        if (String(family?.kind ?? "") !== "schedule") continue;
        const items = Array.isArray(family.items) ? family.items : [];
        count += items.length > 0 ? items.length : 1;
      }
      return count;
    }

    /**
     * Whether scheduled deliveries point at this session.
     * @param {object} plan - one plan from the host.
     * @returns {boolean} true when at least one scheduled task targets it.
     */
    function hasScheduledDelivery(plan) {
      return scheduledDeliveries(plan) > 0;
    }

    /**
     * The label that tells the truth about what a row will do.
     *
     * Two reasons matter now: work running right now (which is why the dialog
     * opens), and a scheduled task aimed at the session (which is not running,
     * but will be removed with it). The runtime merely holding a session is no
     * longer a reason to say anything: that is the plugin's own housekeeping.
     *
     * @param {object} plan - one plan from the host.
     * @returns {{key: string, tone: string|null, params?: object}|null} the tag to render.
     */
    function consentTag(plan) {
      if (plan?.activityKnown === false) return { key: "dialog.activityUnknown", tone: "warning" };
      if (liveWorkFamilies(plan).length > 0) return { key: "dialog.activity", tone: "warning" };
      const scheduled = scheduledDeliveries(plan);
      if (scheduled > 0) return { key: "dialog.scheduled", tone: "warning", params: { count: scheduled } };
      return null;
    }

    /**
     * Summarize a selection so both confirmation steps show the same numbers.
     *
     * @param {object[]} plans - preflight plans.
     * @param {string[]} selectedIds - ids currently checked.
     * @param {(plan: object) => boolean} [isExpired] - unused; reserved.
     * @returns {object} counts used by the dialog.
     */
    function summarizeSelection(plans, selectedIds) {
      const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
      const rows = (Array.isArray(plans) ? plans : []).filter((plan) => selected.has(plan.sessionId));
      return {
        count: rows.length,
        bytes: rows.reduce((sum, plan) => sum + (Number(plan.bytes) || 0), 0),
        runningCount: rows.filter((plan) => plan.running === true).length,
        // Whether the dialog opens at all (any consequence to show)…
        consentCount: rows.filter(needsConsent).length,
        // …and whether it may have to stop something, which is what renames the
        // button. A scheduled task is removed with the session but nothing is
        // stopped, so that case keeps the plain 「删除」.
        forceCount: rows.filter(needsForce).length,
        // The dialog now opens for one reason only (work running right now), but
        // the batch picker still lists sessions that will lose something when
        // they go, so each fact keeps its own count.
        liveWorkCount: rows.filter((plan) => plan.activityKnown !== false && liveWorkFamilies(plan).length > 0).length,
        unknownActivityCount: rows.filter((plan) => plan.activityKnown === false).length,
        // The scheduled tasks aimed at the selection. The host deletes them
        // when it stops the session, so their number is what the user needs to
        // know, not the number of sessions that happen to have one.
        scheduledSessionCount: rows.filter(hasScheduledDelivery).length,
        scheduledDeliveryCount: rows.reduce((sum, plan) => sum + scheduledDeliveries(plan), 0),
        goneCount: rows.filter(isGone).length,
        // Rows whose files are gone but which the runtime still holds: they are
        // leftovers of a delete, not sessions waiting to be deleted, and the
        // dialog has to offer the matching action for them.
        residueCount: rows.filter(isResidue).length,
        // Already-deleted rows are excluded: they are not a blocker, and counting them
        // would tell the user their own successful delete had failed.
        blockedCount: rows.filter((plan) => !isDeletable(plan) && !isGone(plan)).length
      };
    }

    /**
     * Whether the primary action may run.
     * @param {object} dialog - the dialog state.
     * @returns {boolean} true when at least one session is selected.
     */
    function canAdvance(dialog) {
      if (dialog === null || !Array.isArray(dialog.plans)) return false;
      const selected = new Set(dialog.selectedIds ?? []);
      return dialog.plans.some((plan) => selected.has(plan.sessionId));
    }

    /**
     * Split ids into the host's batch size.
     *
     * @param {string[]} ids - ids to split.
     * @param {number} size - maximum per chunk.
     * @returns {string[][]} chunks in input order (empty input ⇒ no chunks).
     */
    function chunkIds(ids, size) {
      const list = Array.isArray(ids) ? ids : [];
      const limit = Math.max(1, Math.floor(Number(size) || 1));
      const chunks = [];
      for (let index = 0; index < list.length; index += limit) chunks.push(list.slice(index, index + limit));
      return chunks;
    }

    /**
     * Whether a single session can be deleted without a confirmation step.
     *
     * This is the shortcut that removes a whole dialog from the common case: the
     * menu item the user just chose *is* the decision, nothing running will be
     * stopped, and nothing is resident, so there is no consent to collect and no
     * consequence to spell out. Anything that would stop work, or that has no
     * files to move, keeps the dialog — the impact has to be visible there.
     *
     * @param {object} plan - one preflight answer.
     * @returns {boolean} true when the delete is unremarkable.
     */
    function isQuickDelete(plan) {
      return (
        plan !== null &&
        typeof plan === "object" &&
        isDeletable(plan) === true &&
        needsConsent(plan) === false &&
        plan.running !== true
      );
    }

    /**
     * Where a delete actually spent its time — but only when that is worth saying.
     *
     * The host times each phase of every session it deletes (locate / inspect /
     * stop / archive / wait / move / cleanup) and ships the numbers back. A fast
     * delete has nothing to explain; a slow one is far easier to fix when the
     * notice says which phase burned the budget instead of leaving the user
     * watching a spinner and guessing.
     *
     * @param {unknown} results - the per-session results from the host.
     * @returns {{total: number, stop: number, wait: number, move: number}|null}
     *   summed phase totals, or `null` when no session reported timings or the
     *   delete was fast enough that naming a phase would be noise.
     */
    function deleteTimings(results) {
      const rows = (Array.isArray(results) ? results : []).filter(
        (row) => row !== null && typeof row === "object" && row.timings !== undefined && row.timings !== null
      );
      if (rows.length === 0) return null;
      const sum = (name) => rows.reduce((total, row) => total + (Number(row.timings?.[name]) || 0), 0);
      const total = rows.reduce(
        (all, row) => all + Object.values(row.timings ?? {}).reduce((phaseTotal, value) => phaseTotal + (Number(value) || 0), 0),
        0
      );
      return total < SLOW_DELETE_MS ? null : { total, stop: sum("stop"), wait: sum("wait"), move: sum("move") };
    }

    /**
     * The request body for `POST /session-trash/delete`.
     *
     * Every selected session is sent: the host decides per session what it can do
     * with it (move it to the bin, or clear a row whose files are already gone)
     * and reports a reason for anything it will not touch. `stopActivity` is set
     * when the host would otherwise refuse for its own reasons — the runtime
     * still holds the session, or something is reported against it — because the
     * host re-checks every one of those facts and this is convenience, not
     * authority.
     *
     * @param {object} dialog - the dialog state.
     * @param {Array<{sessionId: string, displayTitle?: string}>} titles - display titles by id.
     * @returns {object} the request body.
     */
    function buildDeletePayload(dialog, titles = []) {
      const selected = new Set(dialog?.selectedIds ?? []);
      const chosen = (dialog?.plans ?? []).filter((plan) => selected.has(plan.sessionId));
      const titleById = new Map((Array.isArray(titles) ? titles : []).map((row) => [row.sessionId, row.displayTitle]));
      // Releasing the session is housekeeping, not a decision: every session the
      // runtime still holds is released without asking, and every session with
      // work on it has already been consented to by the dialog (or by the user
      // choosing the row in the batch list). One flag, because the host refuses
      // both cases under the same option — see `needsRelease`.
      const release = chosen.some(needsRelease);
      return {
        sessionIds: chosen.map((plan) => plan.sessionId),
        titles: chosen.map((plan) => ({ sessionId: plan.sessionId, title: titleById.get(plan.sessionId) })),
        stopActivity: release,
        force: release,
        waitForReleaseMs: RELEASE_WAIT_MS
      };
    }

    /**
     * Classify a host response envelope.
     * @param {number} status - HTTP status.
     * @param {object} body - decoded body.
     * @returns {{ok: boolean, value?: any, code?: string, message?: string}} normalized outcome.
     */
    function readEnvelope(status, body) {
      if (body !== null && typeof body === "object" && body.ok === true) return { ok: true, value: body.value };
      const message = body !== null && typeof body === "object" && typeof body.message === "string"
        ? body.message
        : `请求失败（HTTP ${String(status)}）`;
      return { ok: false, code: body?.code ?? "http-error", message };
    }

    /**
     * The rows the batch picker shows: ordinary sessions, newest first, blank
     * sessions and subagent children excluded because neither is a conversation a
     * user means to delete.
     *
     * The subagent bit is `origin === "subagent"`, exactly the rule DSH's own
     * sidebar uses to decide what a user sees (`sessionVisible`). `parentId` is
     * *not* that bit: an ordinary fork carries one too, and a fork is a
     * conversation the user may well mean to delete, so filtering on it would
     * silently drop fork rows the sidebar still shows.
     *
     * This list is the *candidate* set only. Whether a candidate may actually be
     * deleted is decided later, by the host's preflight and by the user — see
     * {@link batchVisiblePlans} for the rows the picker ends up offering.
     *
     * @param {object} snapshot - `sessions.list` snapshot.
     * @returns {Array<object>} candidate rows.
     */
    function batchCandidates(snapshot) {
      const byId = snapshot?.byId ?? {};
      const ids = Array.isArray(snapshot?.ids) ? snapshot.ids : Object.keys(byId);
      return ids
        .map((id) => byId[id])
        .filter((row) => row !== undefined && row.blank !== true && row.origin !== "subagent")
        .map((row) => ({
          sessionId: row.id,
          displayTitle: row.displayTitle ?? row.id,
          running: row.running === true,
          cwd: row.cwd,
          archived: false
        }));
    }

    /**
     * The preflight answers the batch picker actually offers.
     *
     * The candidate list comes from the live session list, which still holds rows
     * the user can no longer act on: a session whose files already moved into the
     * recycle bin, and a session the user archived (the sidebar hides those under
     * the default filter). Offering them in a *bulk delete* picker was the bug —
     * the row said 「已删除」 next to a checkbox, so the list promised a deletion
     * that had already happened, and a bulk selection could sweep in rows the
     * user never saw in the sidebar.
     *
     * Both kinds are dropped from the batch list. The single-session dialog keeps
     * them: there the user asked for *that* row, and 「已删除」 there tells the
     * truth about a row that is still on screen.
     *
     * The host's answer is what decides, not the client's guess — the client
     * cannot see the archive set, and only the host can tell a residue row from
     * a session that was merely hidden.
     *
     * @param {Array<object>} plans - the host's preflight answers.
     * @returns {Array<object>} the rows the batch picker may offer.
     */
    function batchVisiblePlans(plans) {
      return (Array.isArray(plans) ? plans : []).filter(
        (plan) => plan?.archived !== true && !isGone(plan)
      );
    }

    /**
     * The partition key of a session: the workspace it belongs to.
     *
     * The workspace is the one dimension the user already thinks in — the
     * sidebar groups by it — so it is the only honest way to split a picker
     * that holds dozens of sessions. The trailing slashes are dropped so that
     * two spellings of the same directory do not become two partitions.
     *
     * @param {string} [cwd] - the session's working directory.
     * @returns {string} the partition key, or `""` when the workspace is unknown.
     */
    function workspaceKey(cwd) {
      const raw = typeof cwd === "string" ? cwd.trim() : "";
      if (raw === "") return "";
      if (raw === "/") return "/";
      return raw.replace(/\/+$/, "");
    }

    /**
     * The short name of a partition: the workspace directory's own name.
     *
     * The full path is shown next to it, because two directories may well
     * share a last segment (`…/a/project-x` and `…/b/project-x`).
     *
     * @param {string} path - the partition path.
     * @returns {string|null} the short name, or null when there is no path.
     */
    function workspaceName(path) {
      if (typeof path !== "string" || path === "" || path === "/") return null;
      const parts = path.split("/").filter((part) => part !== "");
      return parts.length === 0 ? path : parts[parts.length - 1];
    }

    /**
     * Split the rows into partitions by workspace.
     *
     * The partitions keep the order the rows arrived in, so the picker looks
     * like the session list rather than like an alphabetically shuffled index.
     * Rows whose workspace is unknown share one partition instead of forming a
     * partition each.
     *
     * @param {object[]} plans - the rows to partition.
     * @returns {Array<{key: string, path: string|null, rows: object[]}>} the partitions.
     */
    function partitionPlans(plans) {
      const groups = [];
      const index = new Map();
      for (const plan of Array.isArray(plans) ? plans : []) {
        if (plan === null || typeof plan !== "object") continue;
        const path = workspaceKey(plan.cwd);
        let group = index.get(path);
        if (group === undefined) {
          group = { key: path, path: path === "" ? null : path, rows: [] };
          index.set(path, group);
          groups.push(group);
        }
        group.rows.push(plan);
      }
      return groups;
    }

    /**
     * Toggle one partition's collapsed state.
     *
     * @param {string[]} collapsed - the keys of the collapsed partitions.
     * @param {string} key - the partition key.
     * @returns {string[]} the new list of collapsed keys.
     */
    function toggleCollapsed(collapsed, key) {
      const list = Array.isArray(collapsed) ? collapsed : [];
      return list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
    }

    /**
     * How much of one partition is selected.
     *
     * The group checkbox is checked only when every row in it is selected; a
     * partial selection is reported as a count instead, because the primitive
     * has no "half checked" state to render.
     *
     * @param {object[]} rows - the partition's rows.
     * @param {string[]} selectedIds - the ids currently checked.
     * @returns {{total: number, picked: number, all: boolean, none: boolean}} the state.
     */
    function groupSelection(rows, selectedIds) {
      const selected = new Set(Array.isArray(selectedIds) ? selectedIds : []);
      const list = Array.isArray(rows) ? rows : [];
      const picked = list.filter((row) => selected.has(row?.sessionId)).length;
      return {
        total: list.length,
        picked,
        all: list.length > 0 && picked === list.length,
        none: picked === 0
      };
    }

    //#endregion

    //#region locale

    /** Chinese copy; the key set is shared with {@link en}. */
    const zh = {
      "menu.delete": "删除会话",
      "menu.deleteBatch": "批量删除会话…",
      "panel.title": "回收站",
      "panel.empty": "回收站是空的",
      "panel.emptyHint": "删除的会话会先移到这里，可随时恢复。",
      "panel.count": "共 {count} 个",
      "panel.size": "占用 {size}",
      "panel.restore": "恢复",
      "panel.restoreAll": "恢复选中",
      "panel.purge": "彻底删除",
      "panel.purgeAll": "清空回收站",
      "panel.refresh": "刷新",
      "panel.selectAll": "全选",
      "panel.clearSelection": "取消选择",
      "panel.selected": "已选择 {count} 个",
      "panel.expired": "已超过保留期",
      "panel.broken": "{count} 个项目已损坏，无法恢复",
      "panel.brokenItem": "已损坏的项目",
      "panel.deletedAt": "删除于 {age}",
      "panel.retention": "保留 {days} 天",
      "panel.originalCwd": "原工作区：{cwd}",
      "panel.unknownTitle": "未命名会话",
      "panel.loading": "正在读取回收站…",
      "panel.error": "读取回收站失败：{message}",
      "panel.log": "操作日志",
      "panel.logEmpty": "暂无日志",
      "dialog.title.single": "删除此会话？",
      "dialog.title.batch": "批量删除会话",
      "dialog.desc.single": "“{title}”将被删除。会话文件会移到回收站：{root}，之后可随时在那里恢复。",
      "dialog.desc.batch": "已选择 {count} 个会话，它们将被删除。会话文件会移到回收站：{root}，之后可随时在那里恢复。",
      "dialog.consentWork": "{count} 个会话仍有进行中的工作。点击「强制删除」会先停止这些工作，再删除；被停止的工作不会自动继续。",
      "dialog.consentScheduled": "{count} 个定时任务会投递到选中的会话（此刻并没有在跑）。删除会连带删掉这些定时任务，它们不会自动恢复。",
      "dialog.consentUnknown": "{count} 个会话的工作状态无法确认。点击「强制删除」会先尝试停止它们可能仍在进行的工作，再删除。",
      "dialog.skipped": "{count} 个会话的目录无法安全确认，这些删除会被拒绝。",
      "dialog.gone": "已删除",
      "dialog.goneNote": "{count} 个会话已经没有会话文件了（可能已删除或已在回收站里）；清除会把它们从列表和 DSH 的运行时里移除。",
      "dialog.residue": "残留",
      "dialog.residueNote": "{count} 个会话的文件已经不在了，但 DSH 仍在运行时里持有它们，所以侧边栏还留着这一行。清除会把它们从运行时里释放并从列表里移除；如果运行时仍不肯放手，它们会被归档隐藏（把侧边栏视图切到「隐藏已归档」就不会再画出来），重启 DSH 后彻底消失。",
      "dialog.selectHint": "选择要删除的会话",
      "dialog.search": "搜索会话",
      "dialog.groupCount": "{count} 个会话",
      "dialog.groupSelected": "已选 {picked}/{total}",
      "dialog.overviewSelected": "/ 共 {total} 个",
      "dialog.overviewMeta": "{count} 个工作区 · 占用 {size}",
      "dialog.expandAll": "全部展开",
      "dialog.collapseAll": "全部折叠",
      "dialog.groupExpand": "展开该分区",
      "dialog.groupCollapse": "收起该分区",
      "dialog.noSessions": "没有可删除的会话",
      "dialog.blocked": "目录无法确认",
      "dialog.blocked.running": "仍在运行",
      "dialog.blocked.missing": "找不到会话文件",
      "dialog.running": "运行中",
      "dialog.currentTag": "当前会话",
      "dialog.current": "这是你当前正在看的会话：删除会立刻结束这段对话，进行中的工作会被停止，会话文件移入回收站（可以随时恢复）。",
      "dialog.archived": "已归档",
      "dialog.pinned": "已置顶",
      "dialog.activity": "仍有进行中的工作",
      "dialog.activityUnknown": "无法确认该会话是否仍有正在进行的工作",
      "dialog.scheduled": "{count} 个定时任务会投递到此会话",
      "dialog.action.delete": "删除",
      "dialog.action.stopAndDelete": "强制删除",
      "dialog.action.clearResidue": "清除残留",
      "dialog.action.cancel": "取消",
      "dialog.action.purge": "彻底删除",
      "dialog.action.purgeConfirm": "确认彻底删除",
      "dialog.purge.title": "彻底删除？",
      "dialog.purge.desc": "将永久删除 {count} 个会话，占用 {size}。此操作无法撤销，会话文件会被直接抹除。",
      "dialog.restoreFailed": "恢复失败",
      "dialog.busy": "正在处理…",
      "dialog.loading": "正在检查会话…",
      "dialog.working": "正在停止该会话的工作、让它被释放，然后移入回收站；会话运行得越久，这一步越慢。",
      "dialog.result.deleted": "已删除 {count} 个会话",
      "dialog.result.failed": "{count} 个会话删除失败",
      "dialog.result.restored": "已恢复 {count} 个会话",
      "dialog.result.purged": "已彻底删除 {count} 个会话，释放 {size}",
      "notice.trashed": "会话已删除",
      "notice.trashedMany": "{count} 个会话已删除",
      "notice.undo": "撤销",
      "notice.openBin": "查看回收站",
      "notice.restored": "会话已恢复",
      "notice.restoreNotLive": "{count} 个会话的文件已恢复，但没有重新挂载到 DSH 运行时（{reason}）：重启 DSH 后即可继续对话",
      "notice.forced": "{count} 个会话已从 DSH 的运行时释放并从列表中移除（运行时当时还持有它们）",
      "notice.cleaned": "{count} 个会话没有会话目录，已从列表和 DSH 运行时中清除",
      "notice.residue": "{count} 个会话的文件已不存在，但 DSH 仍在运行时里持有它们：已归档隐藏（把侧边栏视图切到「隐藏已归档」就不会再显示），重启 DSH 后彻底消失",
      "notice.residueTrashed": "{count} 个会话已移入回收站（可以随时恢复），但 DSH 仍在运行时里持有它们：已归档隐藏（把侧边栏视图切到「隐藏已归档」就不会再显示），重启 DSH 后彻底消失",
      "notice.unarchiveFailed": "{count} 个会话删除失败后未能取消归档（其文件仍在磁盘上）",
      "notice.slow": "本次删除耗时 {total}ms（停止工作 {stop}ms、等待释放 {wait}ms、移动文件 {move}ms）",
      "notice.join": "；",
      "notice.scheduledGone": "已一并删掉 {count} 个投递到这些会话的定时任务（不会自动恢复）",
      "notice.purged": "已彻底删除",
      "common.close": "关闭",
      "common.cancel": "取消",
      "noWorkspace": "未分组",
      "viewer.title": "进行中的会话",
      "viewer.button": "进行中的会话",
      "viewer.tab": "进行中",
      "viewer.count": "{count} 个",
      "viewer.search": "搜索标题或工作区",
      "viewer.scope.2h": "2 小时",
      "viewer.scope.today": "今天",
      "viewer.scope.yesterday": "昨天",
      "viewer.empty": "现在没有进行中的会话",
      "viewer.unavailable": "会话列表暂时不可用，请稍后重新打开。",
      "viewer.emptyHint": "切到「昨天」可以看到更早的未归档会话。",
      "viewer.noMatch": "没有匹配的会话",
      "viewer.ungrouped": "未归入工作区",
      "viewer.status.running": "运行中",
      "viewer.status.approval": "待确认",
      "viewer.status.plan": "待审阅",
      "viewer.status.question": "待回答",
      "viewer.status.pending": "待处理",
      "viewer.status.unread": "有新回复",
      "viewer.justNow": "刚刚",
      "viewer.minutesAgo": "{count} 分钟前",
      "viewer.hoursAgo": "{count} 小时前",
      "viewer.daysAgo": "{count} 天前"
    };

    /** English copy. */
    const en = {
      "menu.delete": "Delete session",
      "menu.deleteBatch": "Delete multiple sessions…",
      "panel.title": "Recycle bin",
      "panel.empty": "The recycle bin is empty",
      "panel.emptyHint": "Deleted sessions arrive here first and can always be restored.",
      "panel.count": "{count} item(s)",
      "panel.size": "{size} used",
      "panel.restore": "Restore",
      "panel.restoreAll": "Restore selected",
      "panel.purge": "Delete forever",
      "panel.purgeAll": "Empty recycle bin",
      "panel.refresh": "Refresh",
      "panel.selectAll": "Select all",
      "panel.clearSelection": "Clear selection",
      "panel.selected": "{count} selected",
      "panel.expired": "Past retention",
      "panel.broken": "{count} broken item(s) cannot be restored",
      "panel.brokenItem": "Damaged item",
      "panel.deletedAt": "Deleted {age}",
      "panel.retention": "{days}-day retention",
      "panel.originalCwd": "Was in: {cwd}",
      "panel.unknownTitle": "Untitled session",
      "panel.loading": "Reading the recycle bin…",
      "panel.error": "Could not read the recycle bin: {message}",
      "panel.log": "Activity log",
      "panel.logEmpty": "No records yet",
      "dialog.title.single": "Delete this session?",
      "dialog.title.batch": "Delete sessions",
      "dialog.desc.single": "“{title}” will be deleted. Its files move to the recycle bin at {root} and can be restored from there at any time.",
      "dialog.desc.batch": "{count} session(s) will be deleted. Their files move to the recycle bin at {root} and can be restored from there at any time.",
      "dialog.consentWork": "{count} session(s) still have work in progress. “Force delete” stops that work first, then deletes; stopped work does not resume automatically.",
      "dialog.consentScheduled": "{count} scheduled task(s) deliver into the selected sessions (nothing is running right now). Deleting also removes those scheduled tasks; they do not come back on their own.",
      "dialog.consentUnknown": "The work state of {count} session(s) could not be confirmed. “Force delete” tries to stop any work they may still be running, then deletes them.",
      "dialog.skipped": "{count} session(s) have a directory that cannot be safely confirmed; those deletions will be refused.",
      "dialog.gone": "Deleted",
      "dialog.goneNote": "{count} session(s) have no session files left (they may be deleted, or already in the bin). Clearing removes them from this list and from DSH's runtime.",
      "dialog.residue": "Residue",
      "dialog.residueNote": "{count} session(s) have no files left, but DSH's runtime still holds them, so the sidebar keeps drawing the row. Clearing releases them from the runtime and takes them off the list; if the runtime still will not let go, they are archived out of sight (switch the sidebar view to \"hide archived\" and they stop being drawn) and clear for good on the next DSH restart.",
      "dialog.selectHint": "Choose the sessions to delete",
      "dialog.search": "Search sessions",
      "dialog.groupCount": "{count} session(s)",
      "dialog.groupSelected": "{picked}/{total} selected",
      "dialog.overviewSelected": "/ {total} total",
      "dialog.overviewMeta": "{count} workspace(s) · {size} on disk",
      "dialog.expandAll": "Expand all",
      "dialog.collapseAll": "Collapse all",
      "dialog.groupExpand": "Expand this group",
      "dialog.groupCollapse": "Collapse this group",
      "dialog.noSessions": "No sessions to delete",
      "dialog.blocked": "Not located",
      "dialog.blocked.running": "Still running",
      "dialog.blocked.missing": "Session files not found",
      "dialog.running": "Running",
      "dialog.currentTag": "Current session",
      "dialog.current": "This is the session you are looking at right now: deleting it ends this conversation at once, the running work is stopped, and the session files move to the recycle bin (restorable at any time).",
      "dialog.archived": "Archived",
      "dialog.pinned": "Pinned",
      "dialog.activity": "Work still in progress",
      "dialog.activityUnknown": "Cannot confirm whether work is still in progress",
      "dialog.scheduled": "{count} scheduled task(s) deliver into this session",
      "dialog.action.delete": "Delete",
      "dialog.action.stopAndDelete": "Force delete",
      "dialog.action.clearResidue": "Clear residue",
      "dialog.action.cancel": "Cancel",
      "dialog.action.purge": "Delete forever",
      "dialog.action.purgeConfirm": "Delete permanently",
      "dialog.purge.title": "Delete forever?",
      "dialog.purge.desc": "{count} session(s) totalling {size} will be erased permanently. This cannot be undone; the session files are removed outright.",
      "dialog.restoreFailed": "Restore failed",
      "dialog.busy": "Working…",
      "dialog.loading": "Checking the sessions…",
      "dialog.working": "Stopping the session's work, letting it be released, then moving it to the bin; the longer a session has been running, the longer this takes.",
      "dialog.result.deleted": "Deleted {count} session(s)",
      "dialog.result.failed": "{count} session(s) failed to delete",
      "dialog.result.restored": "Restored {count} session(s)",
      "dialog.result.purged": "Permanently deleted {count} session(s), freeing {size}",
      "notice.trashed": "Session deleted",
      "notice.trashedMany": "{count} sessions deleted",
      "notice.undo": "Undo",
      "notice.openBin": "Open recycle bin",
      "notice.restored": "Session restored",
      "notice.restoreNotLive": "{count} session(s) were restored on disk but not re-attached to DSH's runtime ({reason}): restart DSH to continue them",
      "notice.forced": "{count} session(s) were released from DSH's runtime and removed from the list (the runtime was still holding them)",
      "notice.cleaned": "{count} session(s) had no session directory and were cleared from the list and from DSH's runtime",
      "notice.residue": "{count} session(s) have no files left but are still held by DSH's runtime: they are archived out of sight (switch the sidebar view to \"hide archived\" and they stop being drawn) and clear for good on the next DSH restart",
      "notice.residueTrashed": "{count} session(s) were moved to the recycle bin (restorable at any time) but are still held by DSH's runtime: they are archived out of sight (switch the sidebar view to \"hide archived\" and they stop being drawn) and clear for good on the next DSH restart",
      "notice.unarchiveFailed": "{count} session(s) could not be un-archived after a failed delete (their files are still on disk)",
      "notice.slow": "this delete took {total}ms (stopping work {stop}ms, waiting for release {wait}ms, moving files {move}ms)",
      "notice.join": "; ",
      "notice.scheduledGone": "{count} scheduled task(s) aimed at the deleted session(s) were removed as well (they do not come back)",
      "notice.purged": "Permanently deleted",
      "common.close": "Close",
      "common.cancel": "Cancel",
      "noWorkspace": "Ungrouped",
      "viewer.title": "Active sessions",
      "viewer.button": "Active sessions",
      "viewer.tab": "进行中",
      "viewer.count": "{count} session(s)",
      "viewer.search": "Search titles or workspaces",
      "viewer.scope.2h": "2 hours",
      "viewer.scope.today": "Today",
      "viewer.scope.yesterday": "Yesterday",
      "viewer.empty": "No active sessions right now",
      "viewer.unavailable": "Session list unavailable. Reopen shortly.",
      "viewer.emptyHint": "Switch to \"Yesterday\" to see earlier unarchived sessions.",
      "viewer.noMatch": "No matching sessions",
      "viewer.ungrouped": "Ungrouped",
      "viewer.status.running": "Running",
      "viewer.status.approval": "Needs approval",
      "viewer.status.plan": "Needs review",
      "viewer.status.question": "Needs an answer",
      "viewer.status.pending": "Needs you",
      "viewer.status.unread": "New reply",
      "viewer.justNow": "just now",
      "viewer.minutesAgo": "{count} min ago",
      "viewer.hoursAgo": "{count} h ago",
      "viewer.daysAgo": "{count} d ago"
    };

    //#endregion

    //#region host transport

    /**
     * Call the host half over same-origin fetch.
     *
     * @param {string} action - route action (`list`, `delete`, …).
     * @param {object} [options] - call options.
     * @param {"GET"|"POST"} [options.method] - HTTP method.
     * @param {object} [options.body] - JSON body for POST.
     * @param {AbortSignal} [options.signal] - cancellation.
     * @returns {Promise<object>} a normalized `{ok, value|code, message}` envelope.
     */
    async function callHost(action, { method = "GET", body, signal } = {}) {
      const response = await fetch(`${ROUTE}/${action}`, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal
      });
      let decoded = null;
      try {
        decoded = await response.json();
      } catch {
        decoded = null;
      }
      return readEnvelope(response.status, decoded);
    }

    //#endregion

    //#region store

    /**
     * The plugin's single shared store.
     *
     * One instance is created here and handed to every slot registration, so the
     * menu row, the dialogs, the notice, and the panel all read and write the same
     * state. `create` is overridden deliberately: the renderer would otherwise be
     * free to build one instance per entry, and the dialog would never see what the
     * menu row wrote.
     */
    const storeHandle = clientStore.defineStore({
      init: () => ({
        dialog: null,
        bin: { status: "idle", items: [], broken: [], stats: null, error: null, selected: [], maxBatch: DEFAULT_MAX_BATCH },
        purge: null,
        notice: null,
        viewer: { scope: VIEWER_DEFAULT_SCOPE, query: "" }
      }),
      actions: {
        setDialog: (draft, dialog) => {
          draft.dialog = dialog;
        },
        patchDialog: (draft, patch) => {
          if (draft.dialog !== null) draft.dialog = { ...draft.dialog, ...patch };
        },
        setBin: (draft, bin) => {
          draft.bin = bin;
        },
        patchBin: (draft, patch) => {
          draft.bin = { ...draft.bin, ...patch };
        },
        setPurge: (draft, purge) => {
          draft.purge = purge;
        },
        patchPurge: (draft, patch) => {
          if (draft.purge !== null) draft.purge = { ...draft.purge, ...patch };
        },
        setNotice: (draft, notice) => {
          draft.notice = notice;
        },
        patchViewer: (draft, patch) => {
          draft.viewer = { ...draft.viewer, ...patch };
        }
      }
    });

    /** The shared store instance. */
    const storeInstance = storeHandle.create();

    /** The registration-facing handle that pins the shared instance. */
    const storeSeat = { ...storeHandle, create: () => storeInstance };
    /**
     * The same store under a second handle, for session-scoped seats.
     *
     * The renderer refuses to mount one handle under two scopes ("one handle,
     * one scope"), so the strip and the View page get their own handle; it pins
     * the very same instance, so every surface still shares one state.
     */
    const storeSeatSession = { ...storeHandle, create: () => storeInstance };

    //#endregion

    //#region viewer

    /**
     * The live sources the session viewer reads.
     *
     * All three are optional lookups rather than declared dependencies: the
     * viewer is a convenience surface, so a composition that lacks the session
     * or workspace controller should render an empty list instead of failing
     * the whole page's boot audit. `uiSession` is the extra signal on top of the
     * session list — it carries the running state, the pending interaction and
     * the unread-completion flag the host derives per Session.
     *
     * @returns {{sessions: object|null, workspaces: object|null, statuses: object|null}} sources.
     */
    function viewerSources() {
      const read = (name, list) => {
        try {
          const service = ctxRef?.get?.(name);
          return (list ? service?.list : service) ?? null;
        } catch { return null; }
      };
      return {
        sessions: read("sessions", true),
        workspaces: read("workspaces", true),
        statuses: read("uiSession.sessionStatus", false)
      };
    }

    /**
     * Read the "already opened by the user" marks from the browser's storage.
     *
     * Guarded on both globals so the same bundle can run under the Host's
     * server-side render and under `node --test`, neither of which has a
     * `localStorage`. A failure there must never break the whole page: the
     * marks degrade to an in-memory set for that session.
     */
    function loadViewerSeen() {
      try {
        if (typeof localStorage === "undefined") return new Set();
        const raw = localStorage.getItem(VIEWER_SEEN_KEY);
        const ids = raw === null ? [] : JSON.parse(raw);
        return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
      } catch {
        return new Set();
      }
    }

    /** In-memory copy of the marks; the durable copy lives in `localStorage`. */
    let viewerSeenSet = loadViewerSeen();

    /**
     * Mark one session as opened by the user.
     *
     * Persisted immediately so a restart does not make every conversation look
     * unopened again. Once marked, the row falls back to the ordinary time
     * window; before that it is pinned in the list no matter how old it gets.
     *
     * @param {string|null|undefined} id - the session to mark.
     * @returns {void}
     */
    function markViewerSeen(id) {
      if (typeof id !== "string" || id === "") return;
      if (viewerSeenSet.has(id)) return;
      viewerSeenSet = new Set([...viewerSeenSet, id]);
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(VIEWER_SEEN_KEY, JSON.stringify([...viewerSeenSet]));
        }
      } catch {
        /* storage unavailable: the in-memory mark still holds for this session */
      }
    }

    /**
     * Mark a session seen from a "current selection" snapshot.
     *
     * DSH keeps the currently open session in a persisted snapshot
     * (`uiWorkspace.selection`, written on every navigation regardless of where
     * it came from — sidebar, search, restore, or the viewer itself). Reading
     * that snapshot and marking its `sessionId` is what makes "opened anywhere
     * counts as clicked" true, rather than only marking rows clicked inside the
     * viewer. Every step is feature-detected: a composition without the
     * selection store simply marks nothing.
     *
     * @param {object|null} snapshot - the selection snapshot (`{sessionId, ...}`).
     * @returns {string|null} the id that was marked, or null when none.
     */
    function markViewerSeenFromSelection(snapshot) {
      const id = snapshot?.sessionId;
      if (typeof id !== "string" || id === "") return null;
      markViewerSeen(id);
      return id;
    }

    /**
     * Find the observable "current session" selection store, if the host
     * exposes one. DSH's `uiWorkspace` keeps it under `selection`; some versions
     * may name it `current`. Both are feature-detected and never throw.
     *
     * @param {object|null} ctx - the client context.
     * @returns {object|null} a `{getSnapshot, subscribe}` source, or null.
     */
    function viewerSelectionSource(ctx) {
      try {
        const ui = ctx?.get?.("uiWorkspace");
        for (const key of ["selection", "current"]) {
          const candidate = ui?.[key];
          if (candidate !== null && typeof candidate?.getSnapshot === "function") return candidate;
        }
        return null;
      } catch {
        return null;
      }
    }

    /**
     * Subscribe a component to an observable snapshot.
     *
     * The session list, the workspace list and the session statuses are plain
     * `{ getSnapshot, subscribe }` sources, so a small hook is all that is
     * needed; the server snapshot is the current value so a server render does
     * not need a subscription.
     *
     * @param {object|null} source - observable source, or null when absent.
     * @param {any} fallback - value used until the source exists.
     * @returns {any} the current snapshot.
     */
    function useObserved(source, fallback) {
      const [value, setValue] = useState(() => {
        try {
          return source !== null && typeof source?.getSnapshot === "function" ? source.getSnapshot() : fallback;
        } catch {
          return fallback;
        }
      });
      useEffect(() => {
        if (source === null || typeof source?.getSnapshot !== "function") return undefined;
        const read = () => {
          try {
            setValue(source.getSnapshot());
          } catch {
            /* a disposed source keeps the last snapshot; nothing to render */
          }
        };
        read();
        if (typeof source.subscribe !== "function") return undefined;
        const off = source.subscribe(read);
        return typeof off === "function" ? off : undefined;
      }, [source]);
      return value;
    }

    /**
     * The start instant of the selected activity window.
     *
     * `today` starts at the browser's local midnight; `yesterday` starts at the
     * previous local midnight, so it covers today plus yesterday. `all` is an
     * internal sentinel (not a chip) that disables the window entirely.
     *
     * @param {string} scope - one of {@link VIEWER_SCOPES}, or the internal `all`.
     * @param {number} now - reference instant.
     * @returns {number} the window's inclusive start, or `-Infinity`.
     */
    function viewerWindowStart(scope, now) {
      if (scope === "all") return -Infinity;
      if (scope === "today" || scope === "yesterday") {
        const day = new Date(now);
        day.setHours(0, 0, 0, 0);
        if (scope === "yesterday") day.setDate(day.getDate() - 1);
        return day.getTime();
      }
      return now - 2 * 60 * 60 * 1000;
    }

    /**
     * Read one Session's status out of the status snapshot.
     * @param {Map|object|null} statuses - `uiSession.sessionStatus` snapshot.
     * @param {string} id - session id.
     * @returns {object|undefined} the session's status.
     */
    function viewerStatusOf(statuses, id) {
      if (statuses === null || statuses === undefined) return undefined;
      if (typeof statuses.get === "function") return statuses.get(id) ?? undefined;
      return statuses[id];
    }

    /**
     * Whether a Session is doing something the user is expected to return for.
     *
     * This is the "正在进行" core of the viewer: a pending interaction (approval,
     * plan review, question), a running turn, or an unread completion. The time
     * window is the softer second layer and does not replace these three.
     *
     * @param {object} row - session list row.
     * @param {object|undefined} status - its `uiSession` status.
     * @returns {boolean} true when the row needs the user.
     */
    function viewerAttention(row, status) {
      return viewerRank(row, status) < 3;
    }

    /**
     * Sort rank of a row: what is waiting on the user first, then what is
     * running, then what finished unread, then the merely recent rows.
     *
     * @param {object} row - session list row.
     * @param {object|undefined} status - its `uiSession` status.
     * @returns {0|1|2|3} the rank.
     */
    function viewerRank(row, status) {
      if (status?.pendingInteraction !== undefined && status?.pendingInteraction !== null) return 0;
      if (status?.running === true || row?.running === true) return 1;
      if (status?.completionUnread === true) return 2;
      return 3;
    }

    /**
     * The same visibility rule DSH's own sidebar applies to a Session row.
     *
     * Subagent children are not conversations of their own; a blank Session is
     * only listed while it is the one on screen; archived Sessions follow the
     * sidebar's default filter and stay hidden.
     *
     * @param {object} row - session list row.
     * @param {Set<string>} archived - registry-global archived ids.
     * @param {string|null} currentId - the main view's session.
     * @returns {boolean} true when the row may be listed.
     */
    function viewerVisible(row, archived, currentId) {
      if (row === null || row === undefined) return false;
      if (row.origin === "subagent") return false;
      if (row.blank === true && row.id !== currentId) return false;
      if (archived.has(row.id)) return false;
      return true;
    }

    /**
     * Project one session row into the viewer's display shape.
     *
     * @param {object} row - session list row.
     * @param {object|undefined} status - its `uiSession` status.
     * @param {string|null} currentId - the main view's session.
     * @returns {object} the display row.
     */
    function viewerEntry(row, status, currentId) {
      return {
        id: row.id,
        title: row.displayTitle ?? row.id,
        cwd: typeof row.cwd === "string" ? row.cwd : "",
        updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
        running: status?.running === true || row.running === true,
        pending: status?.pendingInteraction?.kind ?? null,
        unread: status?.completionUnread === true,
        attention: viewerAttention(row, status),
        rank: viewerRank(row, status),
        current: row.id === currentId
      };
    }

    /**
     * Order two viewer rows: rank first, then newest activity.
     * @param {object} left - one row.
     * @param {object} right - another row.
     * @returns {number} comparator result.
     */
    function viewerRowOrder(left, right) {
      if (left.rank !== right.rank) return left.rank - right.rank;
      return right.updatedAt - left.updatedAt;
    }

    /**
     * Derive the viewer's groups from the live snapshots.
     *
     * The shape mirrors DSH's own workspace browser: one group per Workspace in
     * the host's order, members resolved from `workspace.sessionIds`, and the
     * Sessions outside every Workspace trailing in a final ungrouped group. A
     * row enters the list when it is waiting on the user, running, or updated
     * inside the selected window; `all` drops the window but keeps the
     * visibility rules (no subagents, no blank placeholders, no archived rows).
     *
     * @param {object} input - `{list, workspaces, statuses, now, scope, query, currentId}`.
     * @returns {Array<{key: string, title: string|null, path: string|null, rows: object[]}>} groups.
     */
    function viewerGroups(input) {
      const { list, workspaces, statuses, now, scope, query, currentId } = input ?? {};
      const byId = list?.byId ?? {};
      const items = Array.isArray(workspaces?.items) ? workspaces.items : [];
      const archived = new Set(Array.isArray(workspaces?.archivedSessionIds) ? workspaces.archivedSessionIds : []);
      const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
      const start = viewerWindowStart(scope, now);
      const accounted = new Set();
      // When no `seen` set is supplied, every row behaves as if already opened,
      // i.e. the plain time window (the pre-existing behaviour). The live list
      // always passes its real marks, so unseen rows are pinned there.
      const seen = input?.seen instanceof Set ? input.seen : null;
      const isSeen = (id) => seen === null || seen.has(id);
      // A row enters the list when it is waiting on the user, or (in All) the
      // window is dropped, or it was touched inside the window. The extra rule:
      // a session the user has NEVER opened is pinned regardless of age — it
      // must not vanish on a timer before they had a chance to look at it.
      // Once opened, it falls back to the normal time window.
      const inScope = (row, status) =>
        scope === "all"
        || viewerAttention(row, status)
        || !isSeen(row.id)
        || (Number.isFinite(row.updatedAt) && row.updatedAt >= start);
      const matches = (row, path, title) => {
        if (needle === "") return true;
        return String(row.displayTitle ?? "").toLowerCase().includes(needle)
          || String(path ?? "").toLowerCase().includes(needle)
          || String(title ?? "").toLowerCase().includes(needle);
      };
      const groups = [];
      for (const workspace of items) {
        const rows = [];
        for (const id of workspace.sessionIds ?? []) {
          const row = byId[id];
          if (row === undefined) continue;
          accounted.add(id);
          if (!viewerVisible(row, archived, currentId)) continue;
          const status = viewerStatusOf(statuses, id);
          if (!inScope(row, status)) continue;
          if (!matches(row, workspace.path, workspace.title)) continue;
          rows.push(viewerEntry(row, status, currentId));
        }
        if (rows.length === 0) continue;
        rows.sort(viewerRowOrder);
        groups.push({ key: String(workspace.workspaceId), title: workspace.title, path: workspace.path, rows });
      }
      const stray = [];
      const ids = Array.isArray(list?.ids) ? list.ids : Object.keys(byId);
      for (const id of ids) {
        if (accounted.has(id)) continue;
        const row = byId[id];
        if (row === undefined) continue;
        if (!viewerVisible(row, archived, currentId)) continue;
        const status = viewerStatusOf(statuses, id);
        if (!inScope(row, status)) continue;
        if (!matches(row, row.cwd, "")) continue;
        stray.push(viewerEntry(row, status, currentId));
      }
      if (stray.length > 0) {
        stray.sort(viewerRowOrder);
        groups.push({ key: "", title: null, path: null, rows: stray });
      }
      return groups;
    }

    /**
     * How many Sessions currently want the user's attention.
     *
     * The header badge shows this, not the row count: "you have three things
     * waiting" is the number worth a glance, while recent-but-settled rows are
     * only worth opening the list for.
     *
     * @param {object|null} list - session list snapshot.
     * @param {object|null} workspaces - workspace snapshot.
     * @param {Map|object|null} statuses - status snapshot.
     * @param {string|null} currentId - the main view's session.
     * @returns {number} the count.
     */
    function viewerAttentionCount(list, workspaces, statuses, currentId) {
      if (list === null || list === undefined) return 0;
      const groups = viewerGroups({ list, workspaces, statuses, now: Date.now(), scope: "all", query: "", currentId });
      let count = 0;
      for (const group of groups) {
        for (const row of group.rows) if (row.attention) count += 1;
      }
      return count;
    }

    /**
     * Relative age text for a viewer row, routed through the locale.
     * @param {number} epochMs - last activity.
     * @param {number} now - reference instant.
     * @param {Function} t - bound translator.
     * @returns {string} display text.
     */
    function formatViewerAge(epochMs, now, t) {
      if (!Number.isFinite(epochMs) || epochMs <= 0) return "";
      const seconds = Math.max(0, Math.round((now - epochMs) / 1000));
      if (seconds < 60) return t("viewer.justNow");
      const minutes = Math.round(seconds / 60);
      if (minutes < 60) return t("viewer.minutesAgo", { count: minutes });
      const hours = Math.round(minutes / 60);
      if (hours < 24) return t("viewer.hoursAgo", { count: hours });
      const days = Math.round(hours / 24);
      return t("viewer.daysAgo", { count: days });
    }

    /**
     * The right-hand label of a viewer row: why it is here, or how long ago it
     * was last touched.
     *
     * @param {object} row - viewer row.
     * @param {number} now - reference instant.
     * @param {Function} t - bound translator.
     * @returns {string} the label.
     */
    function viewerLabel(row, now, t) {
      if (row.pending !== null) {
        if (row.pending === "approval") return t("viewer.status.approval");
        if (row.pending === "plan-review") return t("viewer.status.plan");
        if (row.pending === "question") return t("viewer.status.question");
        return t("viewer.status.pending");
      }
      if (row.running) return t("viewer.status.running");
      if (row.unread) return t("viewer.status.unread");
      return formatViewerAge(row.updatedAt, now, t);
    }

    /**
     * The semantic tone of a viewer row, used by both the leading status dot and
     * the trailing status chip. Waiting on the user is a warning, a live turn is
     * success (green), an unread reply is an accent, and a merely recent session
     * is neutral. Keeping this as a pure function makes the visual mapping
     * testable and keeps it in one place.
     *
     * @param {object} row - a viewer entry (see {@link viewerEntry}).
     * @returns {"warn"|"success"|"accent"|"neutral"} the tone.
     */
    function viewerTone(row) {
      if (row?.pending !== null && row?.pending !== undefined) return "warn";
      if (row?.running === true) return "success";
      if (row?.unread === true) return "accent";
      return "neutral";
    }

    /**
     * Open one Session from the viewer.
     *
     * The viewer is a doorway only: it never renames, archives, deletes or
     * otherwise writes anything. A missing navigation service is a no-op rather
     * than an error, because the list has already done its job.
     *
     * @param {string} sessionId - the row's session.
     * @returns {void}
     */
    function openViewerSession(sessionId) {
      try {
        ctxRef?.get?.("uiWorkspace")?.openSession?.(sessionId);
      } catch {
        /* navigation is the only action here; a miss is harmless */
      }
    }

    //#endregion

    //#region components

    /**
     * One activity family rendered as a list of labelled rows.
     * @param {object} props - `{ activity, t }`.
     * @returns {any} the rows, or null.
     */
    function ActivityList({ activity, t }) {
      const rows = activityRows(activity);
      if (rows.length === 0) return null;
      return h(
        "ul",
        { className: "dsh-trash-activity" },
        rows.map((row, index) =>
          h(
            "li",
            { key: `${row.kind}-${String(index)}` },
            h("span", { className: "dsh-trash-activityKind" }, row.kind),
            h("span", null, row.label)
          )
        )
      );
    }

    /**
     * The session context-menu row that deletes one session.
     *
     * The only action that opens the dialog; the dialog itself lives in
     * `shell.overlay` because this row unmounts with the menu.
     *
     * @param {object} props - slot props: owner share, store hooks, and the locale seat.
     * @returns {any} the menu row.
     */
    function SessionTrashMenuItem(props) {
      const { sessionId, displayTitle, useMenuOpenState, t } = props;
      const [, setMenuOpen] = useMenuOpenState();
      const [busy, setBusy] = useState(false);
      return h(MenuItemButton, {
        danger: true,
        icon: h(IconTrashOutlineRegular, { size: 14 }),
        disabled: busy,
        onSelect: () => {
          setMenuOpen(false);
          setBusy(true);
          Promise.resolve()
            .then(() => openDeleteDialog({ mode: "single", sessionId, displayTitle }, ctxRef))
            .catch(() => {})
            .finally(() => setBusy(false));
        },
        children: t("menu.delete")
      });
    }

    /**
     * The session context-menu row that opens the batch picker.
     *
     * It sits in the session menu because that is the only session-list menu the
     * workspace browser exposes; opening it from any row starts an unanchored
     * batch selection.
     *
     * @param {object} props - slot props.
     * @returns {any} the menu row.
     */
    function BatchTrashMenuItem(props) {
      const { useMenuOpenState, t } = props;
      const [, setMenuOpen] = useMenuOpenState();
      return h(MenuItemButton, {
        danger: true,
        separatorBefore: true,
        icon: h(IconTrashOutlineRegular, { size: 14 }),
        onSelect: () => {
          setMenuOpen(false);
          openDeleteDialog({ mode: "batch" }, ctxRef).catch(() => {});
        },
        children: t("menu.deleteBatch")
      });
    }

    /**
     * The `shell.overlay` seat: the delete dialog, the purge dialog, and the undo
     * notice. Kept separate from the panels so a dialog outlives the row that
     * raised it.
     *
     * @param {object} props - slot props including the store hooks and locale seat.
     * @returns {any} whichever overlay is active, or null.
     */
    function TrashOverlays(props) {
      const { useStore, t } = props;
      const dialog = useStore((state) => state.dialog);
      const purge = useStore((state) => state.purge);
      const notice = useStore((state) => state.notice);
      return h(
        React.Fragment,
        null,
        dialog === null ? null : h(DeleteDialog, { dialog, t }),
        purge === null ? null : h(PurgeDialog, { purge, t }),
        notice === null ? null : h(NoticeToast, { notice, t })
      );
    }

    /**
     * The list itself: scope chips, a search box, and rows grouped by Workspace.
     *
     * One component renders the list wherever it appears, so the button's popover
     * and any future surface can never disagree about what 「进行中」 means.
     *
     * @param {{useStore: Function, t: Function}} props - slot hooks and translator.
     * @returns {any} the shared list.
     */
    function ViewerList({ useStore, t, onOpened }) {
      const viewer = useStore((state) => state.viewer);
      const [now, setNow] = useState(() => Date.now());
      const { sessions, workspaces, statuses } = viewerSources();
      const list = useObserved(sessions, null);
      const workspaceState = useObserved(workspaces, null);
      const statusMap = useObserved(statuses, null);
      // Relative labels and the time window are clock-driven; a timer keeps them
      // honest for as long as the surface is mounted.
      useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), VIEWER_TICK_MS);
        return () => clearInterval(id);
      }, []);
      const scope = VIEWER_SCOPES.includes(viewer?.scope) ? viewer.scope : VIEWER_DEFAULT_SCOPE;
      const query = typeof viewer?.query === "string" ? viewer.query : "";
      const groups = viewerGroups({
        list,
        workspaces: workspaceState,
        statuses: statusMap,
        now,
        scope,
        query,
        currentId: currentMainSessionId(ctxRef),
        seen: viewerSeenSet
      });
      const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
      const body = !list?.byId
        ? h("div", { className: "dsh-trash-viewerEmpty", role: "status" }, t("viewer.unavailable"))
        : groups.length === 0
        ? h("div", { className: "dsh-trash-viewerEmpty" }, [
          h("p", { key: "title" }, query.trim() === "" ? t("viewer.empty") : t("viewer.noMatch")),
          query.trim() === "" && scope !== "yesterday" && scope !== "all"
            ? h("p", { className: "dsh-trash-viewerEmptyHint", key: "hint" }, t("viewer.emptyHint"))
            : null
        ])
        : groups.map((group) =>
          h("section", { className: "dsh-trash-viewerGroup", key: group.key === "" ? "ungrouped" : group.key }, [
            h("div", { className: "dsh-trash-viewerGroupHead", key: "head" }, [
              h("div", { className: "dsh-trash-viewerGroupHeadTop", key: "top" }, [
                h("span", { className: "dsh-trash-viewerGroupName", key: "name", title: group.path ?? "" }, group.title ?? t("viewer.ungrouped")),
                h("span", { className: "dsh-trash-viewerGroupCount", key: "count" }, String(group.rows.length))
              ]),
              group.path === null
                ? null
                : h("span", { className: "dsh-trash-viewerGroupPath", key: "path" }, group.path)
            ]),
            ...group.rows.map((row) => {
              const tone = viewerTone(row);
              return h(
                "button",
                {
                  key: row.id,
                  type: "button",
                  className: "dsh-trash-viewerRow",
                  "data-current": row.current ? "" : undefined,
                  "aria-current": row.current ? "true" : undefined,
                  title: row.cwd === "" ? row.title : `${row.title}\n${row.cwd}`,
                  onClick: () => {
                    // Opening a row is how the user acknowledges it: from now
                    // on it obeys the ordinary time window instead of being
                    // pinned in the list regardless of age.
                    markViewerSeen(row.id);
                    openViewerSession(row.id);
                    onOpened?.();
                  }
                },
                [
                  h("span", { className: "dsh-trash-viewerDot", key: "dot", "data-tone": tone }),
                  h("span", { className: "dsh-trash-viewerRowTitle", key: "title" }, row.title),
                  h(
                    "span",
                    {
                      className: "dsh-trash-viewerBadge",
                      key: "badge",
                      "data-tone": tone,
                      "data-attention": row.attention ? "" : undefined
                    },
                    viewerLabel(row, now, t)
                  )
                ]
              );
            })
          ])
        );
      return h("div", { className: "dsh-trash-viewerList" }, [
        h("div", { className: "dsh-trash-viewerHead", key: "head" }, [
          h("span", { className: "dsh-trash-viewerHeadTitle", key: "title" }, t("viewer.title")),
          h("span", { className: "dsh-trash-viewerHeadCount", key: "count" }, t("viewer.count", { count: total }))
        ]),
        h(
          "div",
          { className: "dsh-trash-viewerScopes", key: "scopes", role: "group", "aria-label": t("viewer.title") },
          VIEWER_SCOPES.map((item) =>
            h(
              "button",
              {
                key: item,
                type: "button",
                className: "dsh-trash-viewerScope",
                "aria-pressed": scope === item ? "true" : "false",
                onClick: () => storeInstance.actions.patchViewer({ scope: item })
              },
              t(`viewer.scope.${item}`)
            )
          )
        ),
        h("div", { className: "dsh-trash-viewerDivider", key: "divider" }),
        h("input", {
          key: "search",
          className: "dsh-trash-search",
          type: "search",
          value: query,
          placeholder: t("viewer.search"),
          "aria-label": t("viewer.search"),
          onChange: (event) => storeInstance.actions.patchViewer({ query: event?.target?.value ?? "" })
        }),
        h("div", { className: "dsh-trash-viewerBody", key: "body" }, body)
      ]);
    }

    /**
     * The 「进行中」 button and the list it drops down.
     *
     * A popover, not a page: switching the main area to a list would hide the
     * conversation the user is reading. The panel is anchored under the button,
     * floats over the content, and a row click both jumps and closes it.
     *
     * @param {{useStore: Function, t: Function}} props - slot hooks and translator.
     * @returns {any} the button plus its open list.
     */
    function ActivityMenu(props) {
      const { useStore, t } = props;
      const viewer = useStore((state) => state.viewer);
      const open = viewer?.open === true;
      const [anchor, setAnchor] = useState(null);
      const buttonRef = useRef(null);
      const { sessions, workspaces, statuses } = viewerSources();
      const list = useObserved(sessions, null);
      const workspaceState = useObserved(workspaces, null);
      const statusMap = useObserved(statuses, null);
      const wait = viewerAttentionCount(list, workspaceState, statusMap, currentMainSessionId(ctxRef));

      // Any session the user opens — from the sidebar, search, restore, or this
      // very list — counts as "clicked". The header button is always mounted,
      // so subscribing here keeps the marks current even while the panel is
      // closed. The snapshot is persisted by the host, so this is a read only.
      useEffect(() => {
        const source = viewerSelectionSource(ctxRef);
        if (source === null) return undefined;
        const read = () => {
          try {
            markViewerSeenFromSelection(source.getSnapshot());
          } catch {
            /* a disposed selection store must not break the header button */
          }
        };
        read();
        if (typeof source.subscribe !== "function") return undefined;
        try {
          const off = source.subscribe(read);
          return typeof off === "function" ? off : undefined;
        } catch {
          return undefined;
        }
      }, []);

      const measure = () => {
        if (typeof window === "undefined") return;
        const rect = buttonRef.current?.getBoundingClientRect?.();
        if (rect === undefined || rect === null) return;
        setAnchor({
          top: Math.round(rect.bottom + 6),
          right: Math.max(8, Math.round(window.innerWidth - rect.right))
        });
      };

      useEffect(() => {
        if (!open || typeof window === "undefined") return undefined;
        measure();
        const onResize = () => measure();
        window.addEventListener("resize", onResize);
        window.addEventListener("scroll", onResize, true);
        return () => {
          window.removeEventListener("resize", onResize);
          window.removeEventListener("scroll", onResize, true);
        };
      }, [open]);

      useEffect(() => {
        if (!open || typeof window === "undefined") return undefined;
        const onKey = (event) => {
          if (event?.key === "Escape") storeInstance.actions.patchViewer({ open: false });
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
      }, [open]);

      const close = () => storeInstance.actions.patchViewer({ open: false });
      return h(React.Fragment, null, [
        h(
          "button",
          {
            key: "trigger",
            ref: buttonRef,
            type: "button",
            className: "dsh-trash-now",
            "aria-haspopup": "dialog",
            "aria-expanded": open,
            "aria-label": t("viewer.button"),
            title: t("viewer.button"),
            onClick: () => storeInstance.actions.patchViewer({ open: !open })
          },
          [
            h(IconFlatListOutlineRegular, { size: 14, key: "icon" }),
            h("span", { className: "dsh-trash-nowLabel", key: "label" }, t("viewer.tab")),
            wait > 0 ? h("span", { className: "dsh-trash-nowCount", key: "count" }, String(wait)) : null
          ]
        ),
        open
          ? h(React.Fragment, { key: "popover" }, [
            h("div", { key: "scrim", className: "dsh-trash-nowScrim", onClick: close }),
            h(
              "div",
              {
                key: "panel",
                className: "dsh-trash-nowPanel",
                role: "dialog",
                "aria-label": t("viewer.title"),
                style: anchor === null ? undefined : { top: `${anchor.top}px`, right: `${anchor.right}px` }
              },
              h(ViewerList, { useStore, t, onOpened: close })
            )
          ])
          : null
      ]);
    }

    /**
     * Shared shell for the two confirmation steps: a titled modal whose body
     * carries the explanation and whose footer carries the actions.
     *
     * @param {object} props - `{title, description, children, footer, t}`.
     * @returns {any} the modal.
     */
    function DialogShell({ title, description, children, footer, t }) {
      return h(
        Modal,
        {
          open: true,
          onClose: () => closeDialog(),
          closeLabel: t("common.close"),
          title,
          description,
          footer,
          className: "dsh-trash-dialog",
          contentClassName: "dsh-trash-dialogContent"
        },
        children
      );
    }

    /** Step one: choose what to delete, with per-session blockers visible. */
    function DeletePickStep({ dialog, t }) {
      const [query, setQuery] = useState("");
      const plans = Array.isArray(dialog.plans) ? dialog.plans : [];
      const selected = useMemo(() => new Set(dialog.selectedIds ?? []), [dialog.selectedIds]);
      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (needle === "") return plans;
        return plans.filter(
          (plan) =>
            plan.sessionId.toLowerCase().includes(needle) ||
            String(dialog.titleById?.[plan.sessionId] ?? "").toLowerCase().includes(needle)
        );
      }, [plans, query, dialog.titleById]);

      const toggle = (sessionId) => {
        const next = new Set(selected);
        if (next.has(sessionId)) next.delete(sessionId);
        else next.add(sessionId);
        storeInstance.actions.patchDialog({ selectedIds: [...next] });
      };
      // Every listed row is selectable: whether a delete can go through is the
      // user's call, and the host answers with a per-session result (a row whose
      // files are already gone is cleared from the list instead of being refused).
      // The row tags describe what will happen; they never take the choice away.
      const selectable = filtered;
      // The session the view is showing right now, so the list can say which one
      // it is: deleting it ends the conversation the user is in.
      const currentId = currentMainSessionId(ctxRef);
      // Partitions. A picker holding dozens of sessions is unreadable as one
      // wall, so the rows are split by the workspace they belong to and each
      // partition can be folded away. A search always unfolds the partitions
      // that still have matches: a match nobody can see is not a match.
      const collapsed = Array.isArray(dialog.collapsedGroups) ? dialog.collapsedGroups : [];
      const searching = query.trim() !== "";
      const groups = useMemo(() => partitionPlans(filtered), [filtered]);
      const allGroups = useMemo(() => partitionPlans(plans), [plans]);
      // Real figures for the review card: selected count, total count, real
      // on-disk bytes of the selection, and the number of workspaces involved.
      // No placeholders — every number here comes from the preflight plans.
      const summary = summarizeSelection(dialog.plans, dialog.selectedIds);
      const totalCount = plans.length;
      const selectedPct = totalCount > 0 ? Math.round((summary.count / totalCount) * 100) : 0;
      const workspaceCount = allGroups.length;

      const renderRow = (plan) => {
        const deletable = isDeletable(plan);
        const gone = isGone(plan);
        const residue = isResidue(plan);
        const isCurrent = plan.sessionId === currentId;
        const title = dialog.titleById?.[plan.sessionId] ?? plan.sessionId;
        return h(
          "li",
          { key: plan.sessionId, className: "dsh-trash-row" },
          h(Checkbox, {
            checked: selected.has(plan.sessionId),
            onChange: () => toggle(plan.sessionId),
            label: title
          }),
          h(
            "div",
            { className: "dsh-trash-rowMeta" },
            plan.running ? h(Tag, { tone: "warning" }, t("dialog.running")) : null,
            // The session the view is showing right now: deleting it ends
            // the conversation the user is in the middle of, which has to be
            // visible in the list, not only in the consequences panel.
            isCurrent ? h(Tag, { tone: "warning" }, t("dialog.currentTag")) : null,
            plan.archived ? h(Tag, null, t("dialog.archived")) : null,
            plan.pinned ? h(Tag, null, t("dialog.pinned")) : null,
            // A row whose files are gone but which the runtime still holds
            // is a leftover, not a deleted session: it is the one that
            // reads as 「已归档且删不掉」, and calling it 已删除 hides the
            // fact that something is still holding it.
            residue ? h(Tag, { tone: "warning" }, t("dialog.residue")) : null,
            !residue && gone ? h(Tag, null, t("dialog.gone")) : null,
            !deletable && !gone ? h(Tag, { tone: "danger" }, t("dialog.blocked")) : null,
            // Why this row needs the user's consent, told as the reason that
            // actually applies: work running now, a scheduled delivery aimed at
            // it, or the runtime merely holding it open. One label claimed the
            // first for all three, which is why a conversation that had long
            // finished still said work was in progress.
            consentTag(plan) && deletable
              ? h(Tag, { tone: consentTag(plan).tone }, t(consentTag(plan).key, consentTag(plan).params))
              : null
          )
        );
      };

      const renderPartition = (group) => {
        const expanded = searching || !collapsed.includes(group.key);
        const state = groupSelection(group.rows, dialog.selectedIds);
        const label = group.path === null ? t("noWorkspace") : workspaceName(group.path) ?? group.path;
        return h(
          "li",
          { key: group.key, className: "dsh-trash-group" },
          h(
            "div",
            { className: "dsh-trash-groupHead" },
            h(
              "button",
              {
                type: "button",
                className: "dsh-trash-groupToggle",
                "aria-expanded": expanded,
                "aria-label": expanded ? t("dialog.groupCollapse") : t("dialog.groupExpand"),
                onClick: () =>
                  storeInstance.actions.patchDialog({ collapsedGroups: toggleCollapsed(collapsed, group.key) })
              },
              h(expanded ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular, { size: 14 })
            ),
            h(
              "span",
              { className: "dsh-trash-groupIcon", "aria-hidden": "true" },
              h(expanded ? IconFolderOpenOutlineRegular : IconFolderCloseRegular, { size: 16 })
            ),
            h(
              "span",
              { className: "dsh-trash-groupNames" },
              h(Checkbox, {
                checked: state.all,
                onChange: () => {
                  const next = new Set(dialog.selectedIds ?? []);
                  for (const row of group.rows) {
                    if (state.all) next.delete(row.sessionId);
                    else next.add(row.sessionId);
                  }
                  storeInstance.actions.patchDialog({ selectedIds: [...next] });
                },
                label
              }),
              group.path === null ? null : h("span", { className: "dsh-trash-groupPath" }, group.path)
            ),
            h(
              "span",
              { className: "dsh-trash-muted dsh-trash-groupCount" },
              state.picked === 0
                ? t("dialog.groupCount", { count: state.total })
                : t("dialog.groupSelected", { picked: state.picked, total: state.total })
            )
          ),
          expanded ? h("ul", { className: "dsh-trash-list" }, group.rows.map(renderRow)) : null
        );
      };

      return h(
        React.Fragment,
        null,
        dialog.mode === "batch"
          ? h(
              "div",
              { className: "dsh-trash-overview", role: "status" },
              h(
                "div",
                { className: "dsh-trash-overviewRing", style: { "--pct": selectedPct } },
                h("span", null, `${selectedPct}%`)
              ),
              h(
                "div",
                { className: "dsh-trash-overviewBody" },
                h(
                  "div",
                  { className: "dsh-trash-overviewTop" },
                  h("span", { className: "dsh-trash-overviewNum" }, String(summary.count)),
                  h("span", { className: "dsh-trash-overviewLabel" }, t("dialog.overviewSelected", { total: totalCount }))
                ),
                h(
                  "div",
                  { className: "dsh-trash-overviewMeta" },
                  t("dialog.overviewMeta", { count: workspaceCount, size: formatBytes(summary.bytes) })
                ),
                h("div", { className: "dsh-trash-overviewBar" }, h("i", { style: { width: `${selectedPct}%` } }))
              )
            )
          : null,
        dialog.mode === "batch"
          ? h(
              "div",
              { className: "dsh-trash-searchWrap" },
              h("span", { className: "dsh-trash-searchIcon", "aria-hidden": "true" }, h(IconSearchOutlineRegular, { size: 16 })),
              h("input", {
                className: "dsh-trash-search",
                type: "search",
                placeholder: t("dialog.search"),
                value: query,
                onChange: (event) => setQuery(event.target.value)
              })
            )
          : null,
        dialog.mode === "batch"
          ? h(
              "div",
              { className: "dsh-trash-bulk" },
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-trash-tool",
                  onClick: () => storeInstance.actions.patchDialog({ selectedIds: selectable.map((plan) => plan.sessionId) })
                },
                h(IconChecklistOutlineRegular, { size: 15 }),
                t("panel.selectAll")
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-trash-tool",
                  onClick: () => storeInstance.actions.patchDialog({ selectedIds: [] })
                },
                h(IconCloseOutlineRegular, { size: 15 }),
                t("panel.clearSelection")
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-trash-tool",
                  onClick: () => storeInstance.actions.patchDialog({ collapsedGroups: [] })
                },
                h(IconChevronDownOutlineRegular, { size: 15 }),
                t("dialog.expandAll")
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-trash-tool",
                  onClick: () =>
                    storeInstance.actions.patchDialog({ collapsedGroups: allGroups.map((group) => group.key) })
                },
                h(IconChevronUpOutlineRegular, { size: 15 }),
                t("dialog.collapseAll")
              ),
              h(
                "span",
                { className: "dsh-trash-bulkCount", "data-active": selected.size > 0 ? "true" : "false" },
                h(IconChecklistOutlineRegular, { size: 14 }),
                t("panel.selected", { count: selected.size })
              )
            )
          : null,
        plans.length === 0
          ? h(
              "p",
              { className: "dsh-trash-muted" },
              // An empty list while the preflight is still running is not an empty
              // list: it is an unfinished check. Saying "no session files" here
              // would blame the user's files for a request that had not landed.
              dialog.loading === true
                ? h(IconLoadingOutlineRegular, { size: 14 })
                : null,
              dialog.loading === true ? ` ${t("dialog.loading")}` : t(dialog.mode === "batch" ? "dialog.noSessions" : "dialog.blocked.missing")
            )
          : dialog.mode === "batch"
            ? h(
                "ul",
                { className: "dsh-trash-groups", "aria-label": t("dialog.selectHint") },
                groups.map(renderPartition)
              )
            : h("ul", { className: "dsh-trash-list", "aria-label": t("dialog.selectHint") }, filtered.map(renderRow))
      );
    }

    /**
     * The consequences of what is about to happen.
     *
     * This is the *only* confirmation step: one click on the dialog's primary
     * button moves the selection into the recycle bin. The safety comes from the
     * bin being recoverable plus telling the user up front what will move and what
     * work will be stopped, not from making them click twice.
     */
    function DeleteConsequences({ dialog, t }) {
      const summary = summarizeSelection(dialog.plans, dialog.selectedIds);
      const currentId = currentMainSessionId(ctxRef);
      const deletesCurrent = currentId !== null && (dialog.selectedIds ?? []).includes(currentId);
      // A warning line is an icon in a tinted callout; the copy stays the direct
      // child of the <p> so text-based assertions keep reading it.
      const warning = (key, params) =>
        h(
          "p",
          { className: "dsh-trash-warning" },
          h(IconWarningOutlineRegular, { size: 15 }),
          h("span", null, t(key, params))
        );
      return h(
        "div",
        { className: "dsh-trash-summary" },
        // The one consequence the user cannot undo by restoring from the bin:
        // the conversation on screen stops existing.
        deletesCurrent ? warning("dialog.current") : null,
        // One line per reason that actually applies. A single "work is in
        // progress" sentence for every session that needs consent is what made
        // a finished conversation claim it was still busy: the runtime merely
        // holding a session and a scheduled delivery aimed at it are two
        // different things, and both are different from running work.
        summary.liveWorkCount > 0 ? warning("dialog.consentWork", { count: summary.liveWorkCount }) : null,
        summary.unknownActivityCount > 0 ? warning("dialog.consentUnknown", { count: summary.unknownActivityCount }) : null,
        summary.scheduledDeliveryCount > 0 ? warning("dialog.consentScheduled", { count: summary.scheduledDeliveryCount }) : null,
        summary.blockedCount > 0
          ? h("p", { className: "dsh-trash-muted" }, t("dialog.skipped", { count: summary.blockedCount }))
          : null,
        summary.residueCount > 0
          ? h("p", { className: "dsh-trash-muted" }, t("dialog.residueNote", { count: summary.residueCount }))
          : summary.goneCount > 0
            ? h("p", { className: "dsh-trash-muted" }, t("dialog.goneNote", { count: summary.goneCount }))
            : null,
        dialog.error == null ? null : h("p", { className: "dsh-trash-error", role: "alert" }, String(dialog.error))
      );
    }

    /** The delete dialog: pick, see the consequences, delete into the bin. */
    function DeleteDialog({ dialog, t }) {
      const summary = summarizeSelection(dialog.plans, dialog.selectedIds);
      const canDelete = canAdvance(dialog);
      // The first moments of a delete are normal. Past that, say what the host is
      // actually doing instead of leaving a spinner that looks stuck.
      const [busy, setBusy] = useState(false);
      useEffect(() => {
        if (dialog.pending !== true) {
          setBusy(false);
          return undefined;
        }
        const timer = setTimeout(() => setBusy(true), PENDING_HINT_MS);
        return () => clearTimeout(timer);
      }, [dialog.pending]);
      const footer = h(
        React.Fragment,
        null,
        h(
          Button,
          { variant: "outline", disabled: dialog.pending === true, onClick: () => closeDialog() },
          t("dialog.action.cancel")
        ),
        h(
          Button,
          {
            variant: "outline",
            className: "dsh-trash-danger dsh-trash-deleteCta",
            disabled: dialog.pending === true || !canDelete,
            onClick: () => confirmDelete()
          },
          // A selection made only of leftovers is a cleanup, not a delete: the
          // files are already gone, so the button says what it does. A mixed
          // selection still deletes, and says so.
          summary.count > 0 && summary.residueCount === summary.count
            ? t("dialog.action.clearResidue")
            : summary.forceCount > 0
              ? t("dialog.action.stopAndDelete")
              : t("dialog.action.delete")
        )
      );
      const title = t(dialog.mode === "batch" ? "dialog.title.batch" : "dialog.title.single");
      const description =
        dialog.mode === "single"
          ? t("dialog.desc.single", {
              title: dialog.singleTitle ?? dialog.sessionIds?.[0] ?? "",
              root: String(dialog.root ?? "")
            })
          : t("dialog.desc.batch", { count: summary.count, root: String(dialog.root ?? "") });
      return h(
        DialogShell,
        { title, description, footer, t },
        dialog.pending === true
          ? h("p", { className: "dsh-trash-muted" }, h(IconLoadingOutlineRegular, { size: 14 }), t("dialog.busy"))
          : null,
        dialog.pending === true && busy === true
          ? h("p", { className: "dsh-trash-muted" }, t("dialog.working"))
          : null,
        h(DeletePickStep, { dialog, t }),
        h(DeleteConsequences, { dialog, t })
      );
    }

    /**
     * The irreversible purge confirmation. Confirming this dialog is the consent,
     * so the button is live immediately and no extra acknowledgement step exists.
     */
    function PurgeDialog({ purge, t }) {
      const count = Number(purge.count ?? 0);
      const size = formatBytes(purge.bytes ?? 0);
      return h(
        DialogShell,
        {
          title: t("dialog.purge.title"),
          description: t("dialog.purge.desc", { count, size }),
          t,
          footer: h(
            React.Fragment,
            null,
            h(Button, { variant: "outline", disabled: purge.pending === true, onClick: () => storeInstance.actions.setPurge(null) }, t("dialog.action.cancel")),
            h(
              Button,
              {
                variant: "outline",
                className: "dsh-trash-danger",
                disabled: purge.pending === true,
                onClick: () => confirmPurge().catch(() => {})
              },
              t("dialog.action.purgeConfirm")
            )
          )
        },
        purge.error == null ? null : h("p", { className: "dsh-trash-error", role: "alert" }, String(purge.error))
      );
    }

    /** The undo notice, matching the archive flow's affordance. */
    function NoticeToast({ notice, t }) {
      const actions = [];
      if (notice.undo !== null && notice.undo !== undefined) {
        actions.push({
          prefix: " ",
          label: t("notice.undo"),
          onClick: () => {
            undoNotice(notice).catch(() => {});
          }
        });
      }
      actions.push({
        prefix: " ",
        label: t("notice.openBin"),
        onClick: () => openBinPanel()
      });
      return h(Toast, {
        text: notice.detail == null ? notice.text : `${notice.text} · ${String(notice.detail)}`,
        tone: notice.tone ?? "success",
        actions,
        onDone: () => storeInstance.actions.setNotice(null)
      });
    }

    /**
     * The recycle-bin page: list, restore, purge, and the audit log.
     *
     * @param {object} props - slot props including the store hooks and locale seat.
     * @returns {any} the page.
     */
    function TrashPanel(props) {
      const { useStore, t } = props;
      const bin = useStore((state) => state.bin);
      const selected = useMemo(() => new Set(bin.selected ?? []), [bin.selected]);
      const rows = Array.isArray(bin.items) ? bin.items : [];
      // Damaged items are reported by the host in a separate list: they cannot be
      // restored, but the user must still see them and be able to purge them.
      const brokenRows = Array.isArray(bin.broken) ? bin.broken : [];
      const loading = bin.status === "loading";

      useEffect(() => {
        refreshBin().catch(() => {});
      }, []);

      const toggle = (trashId) => {
        const next = new Set(selected);
        if (next.has(trashId)) next.delete(trashId);
        else next.add(trashId);
        storeInstance.actions.patchBin({ selected: [...next] });
      };
      const selectedRows = rows.filter((row) => selected.has(row.trashId));
      const selectedBroken = brokenRows.filter((row) => selected.has(row.trashId));
      // Only intact items can be restored; both kinds can be purged.
      const selectedBytes = selectedRows.reduce((sum, row) => sum + (row.totalBytes ?? 0), 0);
      const selectedCount = selectedRows.length + selectedBroken.length;
      const selectedPurgeIds = [...selectedRows.map((row) => row.trashId), ...selectedBroken.map((row) => row.trashId)];

      return h(
        "section",
        { className: "dsh-trash-panel", "aria-label": t("panel.title") },
        h(
          "header",
          { className: "dsh-trash-panelHead" },
          h("h2", null, t("panel.title")),
          h(
            "div",
            { className: "dsh-trash-panelActions" },
            h(
              Tooltip,
              { label: t("panel.refresh"), side: "bottom", delayMs: 400 },
              h(
                "button",
                {
                  type: "button",
                  className: "dsh-trash-iconButton",
                  "aria-label": t("panel.refresh"),
                  onClick: () => {
                    refreshBin().catch(() => {});
                  },
                  disabled: loading
                },
                h(IconRefreshOutlineRegular, { size: 14 })
              )
            )
          )
        ),
        bin.stats === null
          ? null
          : h(
              "p",
              { className: "dsh-trash-stats" },
              t("panel.count", { count: bin.stats.count ?? rows.length }),
              bin.stats.bytes > 0 ? ` · ${t("panel.size", { size: formatBytes(bin.stats.bytes) })}` : "",
              bin.stats.retentionDays > 0 ? ` · ${t("panel.retention", { days: bin.stats.retentionDays })}` : ""
            ),
        loading && rows.length === 0 ? h("p", { className: "dsh-trash-muted" }, t("panel.loading")) : null,
        bin.error == null ? null : h("p", { className: "dsh-trash-error", role: "alert" }, t("panel.error", { message: String(bin.error) })),
        bin.broken !== null && Array.isArray(bin.broken) && bin.broken.length > 0
          ? h("p", { className: "dsh-trash-warning" }, t("panel.broken", { count: bin.broken.length }))
          : null,
        rows.length === 0 && brokenRows.length === 0
          ? h(
              "div",
              { className: "dsh-trash-empty" },
              h(IconTrashOutlineRegular, { size: 24 }),
              h("p", null, t("panel.empty")),
              h("p", { className: "dsh-trash-muted" }, t("panel.emptyHint"))
            )
          : h(
              React.Fragment,
              null,
              h(
                "div",
                { className: "dsh-trash-bulk" },
                h(
                  Button,
                  {
                    variant: "ghost",
                    size: "sm",
                    onClick: () =>
                      storeInstance.actions.patchBin({
                        selected: [...rows.map((row) => row.trashId), ...brokenRows.map((row) => row.trashId)]
                      })
                  },
                  t("panel.selectAll")
                ),
                h(Button, { variant: "ghost", size: "sm", onClick: () => storeInstance.actions.patchBin({ selected: [] }) }, t("panel.clearSelection")),
                h(
                  Button,
                  {
                    variant: "outline",
                    size: "sm",
                    disabled: selectedRows.length === 0,
                    onClick: () => {
                      restoreSelected(selectedRows.map((row) => row.trashId)).catch(() => {});
                    }
                  },
                  t("panel.restoreAll")
                ),
                h(
                  Button,
                  {
                    variant: "outline",
                    size: "sm",
                    className: "dsh-trash-danger",
                    disabled: selectedCount === 0,
                    onClick: () => {
                      storeInstance.actions.setPurge({
                        trashIds: selectedPurgeIds,
                        count: selectedCount,
                        bytes: selectedBytes,
                        pending: false,
                        error: null
                      });
                    }
                  },
                  t("panel.purge")
                ),
                h(
                  Button,
                  {
                    variant: "outline",
                    size: "sm",
                    className: "dsh-trash-danger",
                    onClick: () => {
                      // The `["*"]` sentinel asks the host to erase whatever the bin
                      // holds, so it stays one request.
                      storeInstance.actions.setPurge({
                        trashIds: ["*"],
                        count: rows.length + brokenRows.length,
                        bytes: bin.stats?.bytes ?? 0,
                        pending: false,
                        error: null
                      });
                    }
                  },
                  t("panel.purgeAll")
                )
              ),
              h(
                "ul",
                { className: "dsh-trash-list" },
                rows.map((row) =>
                  h(
                    "li",
                    { key: row.trashId, className: "dsh-trash-row" },
                    h(Checkbox, { checked: selected.has(row.trashId), onChange: () => toggle(row.trashId), label: row.title ?? t("panel.unknownTitle") }),
                    h(
                      "div",
                      { className: "dsh-trash-rowMeta" },
                      h("span", { className: "dsh-trash-muted" }, t("panel.deletedAt", { age: formatAge(row.deletedAt) })),
                      row.expired ? h(Tag, { tone: "warning" }, t("panel.expired")) : null,
                      h("span", { className: "dsh-trash-muted" }, formatBytes(row.totalBytes)),
                      row.cwd ? h("span", { className: "dsh-trash-muted" }, row.cwd) : null
                    ),
                    h(
                      "div",
                      { className: "dsh-trash-rowActions" },
                      h(
                        Tooltip,
                        { label: t("panel.restore"), side: "bottom", delayMs: 400 },
                        h(
                          "button",
                          {
                            type: "button",
                            className: "dsh-trash-iconButton",
                            "aria-label": t("panel.restore"),
                            onClick: () => {
                              restoreSelected([row.trashId]).catch(() => {});
                            }
                          },
                          h(IconUnarchiveOutlineRegular, { size: 14 })
                        )
                      )
                    )
                  )
                )
              ),
              // Damaged items are listed as rows of their own: a count alone would
              // leave the user with an entry they cannot act on.
              brokenRows.length === 0
                ? null
                : h(
                    "ul",
                    { className: "dsh-trash-list" },
                    brokenRows.map((row) =>
                      h(
                        "li",
                        { key: row.trashId, className: "dsh-trash-row" },
                        h(Checkbox, {
                          checked: selected.has(row.trashId),
                          onChange: () => toggle(row.trashId),
                          label: `${t("panel.brokenItem")} (${String(row.state ?? "broken")})`
                        }),
                        h(
                          "div",
                          { className: "dsh-trash-rowMeta" },
                          h(Tag, { tone: "danger" }, String(row.state ?? "broken")),
                          row.error ? h("span", { className: "dsh-trash-muted" }, String(row.error)) : null
                        )
                      )
                    )
                  )
            ),
        Array.isArray(bin.log) && bin.log.length > 0
          ? h(
              "details",
              { className: "dsh-trash-log" },
              h("summary", null, t("panel.log")),
              h(
                "ul",
                null,
                bin.log.slice(0, 50).map((record, index) =>
                  h(
                    "li",
                    { key: `${String(record.ts)}-${String(index)}` },
                    `${String(record.tsIso ?? "")} · ${String(record.op ?? "")} · ${String(record.outcome ?? "")} · ${String(record.sessionId ?? record.trashId ?? "")}`
                  )
                )
              )
            )
          : h("details", { className: "dsh-trash-log" }, h("summary", null, t("panel.log")), h("p", { className: "dsh-trash-muted" }, t("panel.logEmpty")))
      );
    }

    //#endregion

    //#region verbs

    /**
     * Read the session rows the batch picker offers, tolerating a late `sessions`
     * service: the picker simply shows nothing to delete rather than throwing.
     *
     * @param {object} ctx - browser plugin context.
     * @returns {Array<object>} candidate rows with display titles.
     */
    function sessionRows(ctx) {
      try {
        const sessions = ctx.get("sessions");
        const snapshot = sessions?.list?.getSnapshot?.();
        return batchCandidates(snapshot);
      } catch {
        return [];
      }
    }

    /**
     * Ask the host for the bin root the description names.
     *
     * Only needed against a host half that predates the richer preflight answer:
     * the two halves reload independently, so this file can be newer than the
     * process serving it.
     *
     * @returns {Promise<string|null>} the root, or null when even that fails.
     */
    async function fallbackRoot() {
      const status = await callHost("status").catch(() => ({ ok: false }));
      return status.ok === true ? status.value?.root ?? null : null;
    }

    /**
     * Open the delete dialog: preflight the host's sessions, then show step one.
     *
     * A single session with nothing running and nothing resident skips the dialog
     * entirely: choosing 「删除」 in its menu already is the decision, there is no
     * consent to collect, and the undo in the notice is the way back. Anything
     * that would stop work, or that cannot be located, still gets the dialog so
     * the consequence is on screen before anything moves.
     *
     * @param {object} request - `{mode, sessionId?, displayTitle?}`.
     * @param {object} ctx - browser plugin context.
     * @returns {Promise<void>} resolves once the dialog state is published (or the
     *   quick delete has settled).
     */
    async function openDeleteDialog(request, ctx) {
      const rows = sessionRows(ctx);
      const titleById = Object.fromEntries(rows.map((row) => [row.sessionId, row.displayTitle]));
      let sessionIds;
      let singleTitle;
      if (request.mode === "single") {
        sessionIds = [request.sessionId];
        singleTitle = request.displayTitle ?? titleById[request.sessionId] ?? request.sessionId;
        titleById[request.sessionId] = singleTitle;
      } else {
        sessionIds = rows.map((row) => row.sessionId);
      }
      // Open the dialog before the preflight: the host may take a moment to
      // answer, and a list that is still empty because the check has not run
      // yet must not be drawn as "no session files" — that is a wrong answer,
      // not an empty one.
      storeInstance.actions.setDialog({
        mode: request.mode,
        sessionIds,
        titleById,
        singleTitle,
        plans: [],
        selectedIds: request.mode === "single" ? sessionIds : [],
        // Which partitions the user folded away. Part of the dialog state, so it
        // survives the re-renders the selection causes.
        collapsedGroups: [],
        pending: false,
        loading: true,
        error: null,
        root: null,
        maxBatch: DEFAULT_MAX_BATCH
      });
      if (request.mode === "single") {
        const outcome = await callHost("plan", { method: "POST", body: { sessionIds } });
        if (outcome.ok === true) {
          const plans = outcome.value?.plans ?? [];
          const plan = plans[0];
          // Absent means on: a host half that predates the flag has no setting to
          // honour, and the caller can always turn it off with `quickDelete: false`.
          const quick = outcome.value?.quickDelete !== false;
          const singleRoot = outcome.value?.root ?? (await fallbackRoot());
          const singleMaxBatch =
            Number(outcome.value?.maxBatch) > 0 ? Number(outcome.value.maxBatch) : DEFAULT_MAX_BATCH;
          if (quick === true && plans.length === 1 && isQuickDelete(plan)) {
            const result = await performDelete({
              mode: "single",
              sessionIds,
              titleById,
              singleTitle,
              plans,
              selectedIds: sessionIds,
              maxBatch: singleMaxBatch
            });
            if (result.ok === true) return;
            // The quick path failed for a reason the dialog can explain and retry
            // (the host refused it, say), so fall through with the plan in hand.
            storeInstance.actions.setDialog({
              mode: "single",
              sessionIds,
              titleById,
              singleTitle,
              plans,
              selectedIds: sessionIds,
              pending: false,
              loading: false,
              error: result.message,
              root: singleRoot,
              maxBatch: singleMaxBatch
            });
            return;
          }
          storeInstance.actions.setDialog({
            mode: "single",
            sessionIds,
            titleById,
            singleTitle,
            plans,
            selectedIds: sessionIds,
            pending: false,
            loading: false,
            error: null,
            root: singleRoot,
            maxBatch: singleMaxBatch
          });
          return;
        }
        // A failed preflight still opens the dialog, so the reason is visible.
        // The host already answered about this session: asking a second time
        // would only repeat the same answer (or the same failure) with extra
        // load on the host.
        storeInstance.actions.patchDialog({
          loading: false,
          plans: [],
          error: outcome.message
        });
        return;
      }
      storeInstance.actions.setDialog({
        mode: request.mode,
        sessionIds,
        titleById,
        singleTitle,
        plans: [],
        selectedIds: request.mode === "single" ? sessionIds : [],
        collapsedGroups: [],
        pending: false,
        loading: false,
        error: null,
        root: null,
        maxBatch: DEFAULT_MAX_BATCH
      });
      const plans = [];
      let root = null;
      let maxBatch = DEFAULT_MAX_BATCH;
      // The host caps one preflight call. Chunking here instead of letting the
      // whole dialog fail on a long list is the difference between "the first 100
      // rows open normally" and "the batch entry does not work at all".
      for (const chunk of chunkIds(sessionIds, DEFAULT_MAX_BATCH)) {
        const outcome = await callHost("plan", { method: "POST", body: { sessionIds: chunk } });
        if (outcome.ok !== true) {
          storeInstance.actions.patchDialog({ plans, error: outcome.message, pending: false, loading: false });
          return;
        }
        for (const plan of outcome.value?.plans ?? []) plans.push(plan);
        root = outcome.value?.root ?? root;
        maxBatch = Number(outcome.value?.maxBatch) > 0 ? Number(outcome.value.maxBatch) : maxBatch;
      }
      for (const plan of plans) {
        if (plan.cwd && titleById[plan.sessionId] === undefined) titleById[plan.sessionId] = plan.sessionId;
      }
      // A host half that predates this change answers `/plan` without the bin root
      // (the two halves reload independently: a page refresh picks up this file
      // while the host keeps running its old code until DSH restarts). Ask for it
      // separately rather than render a description with a hole in it.
      if (root === null) root = await fallbackRoot();
      if (request.mode !== "batch") {
        storeInstance.actions.patchDialog({ plans, titleById, root, maxBatch, error: null, loading: false });
        return;
      }
      // The batch picker only offers rows the user can still act on. A session
      // whose files already moved into the recycle bin, and a session the user
      // archived (the sidebar hides those), are still in the live list and would
      // otherwise sit in a bulk-delete picker with a checkbox next to them —
      // promising a deletion that already happened, and letting a bulk selection
      // sweep in rows the user never saw. The single-session dialog keeps them:
      // there the user asked for that row by name.
      const visible = batchVisiblePlans(plans);
      const visibleIds = new Set(visible.map((plan) => plan.sessionId));
      storeInstance.actions.patchDialog({
        plans: visible,
        // The dialog's id list must follow the rows it shows, or a stale id would
        // travel into the delete payload as a session the list no longer offers.
        sessionIds: sessionIds.filter((id) => visibleIds.has(id)),
        titleById,
        root,
        maxBatch,
        error: null,
        loading: false
      });
    }

    /** @returns {void} close the dialog. */
    function closeDialog() {
      storeInstance.actions.setDialog(null);
    }

    /**
     * Summarize why a batch partly failed, so a count is never the whole answer.
     *
     * @param {Array<object>} results - per-session results from the host.
     * @returns {string} a short, deduplicated reason list.
     */
    function describeFailures(results) {
      const seen = new Map();
      for (const row of Array.isArray(results) ? results : []) {
        if (row?.ok === true) continue;
        const label = String(row?.message ?? row?.code ?? "unknown");
        seen.set(label, (seen.get(label) ?? 0) + 1);
      }
      return [...seen.entries()]
        .map(([label, count]) => (count > 1 ? `${label} ×${String(count)}` : label))
        .slice(0, 5)
        .join("；");
    }

    /**
     * @returns {string[]} the trash ids created by a delete response.
     *
     * A fileless session that was merely cleared has no bin item, so its null id
     * is dropped: the undo action must never offer to restore something the bin
     * does not hold.
     */
    function trashIdsOf(results) {
      return (Array.isArray(results) ? results : [])
        .filter((row) => row.ok === true)
        .map((row) => row.trashId)
        .filter((trashId) => typeof trashId === "string" && trashId !== "");
    }

    /**
     * Release this client's reference to any session it is about to delete.
     *
     * A session the view still holds cannot be disposed by the host, so the delete
     * would stall and then refuse — while the user's work had already been stopped.
     * Releasing is therefore the client's responsibility, and it is done by
     * navigating to a surviving session (or by dropping the main selection when
     * nothing survives). The host additionally archives as a fallback, so this is an
     * accelerant rather than the only defence.
     *
     * @param {string[]} targets - sessions about to be deleted.
     * @param {object} ctx - browser plugin context.
     * @returns {boolean} whether a release was attempted.
     */
    function releaseOpenTargets(targets, ctx) {
      try {
        const uiWorkspace = ctx?.get("uiWorkspace");
        if (uiWorkspace === undefined) return false;
        const open = uiWorkspace.mainReference?.sessionId;
        if (typeof open !== "string" || !targets.includes(open)) return false;
        const rows = sessionRows(ctx);
        const survivor = rows.find((row) => !targets.includes(row.sessionId));
        if (survivor !== undefined && typeof uiWorkspace.openSession === "function") {
          uiWorkspace.openSession(survivor.sessionId);
          return true;
        }
        if (typeof uiWorkspace.clearMain === "function") {
          // Nothing survives: drop the selection rather than leave the view on a
          // session whose files are about to move.
          uiWorkspace.clearMain();
          return true;
        }
        return false;
      } catch {
        /* the host's archive-based release still applies */
        return false;
      }
    }

    /**
     * The session the view is showing right now.
     *
     * Deleting it ends the conversation the user is in the middle of, so the
     * dialog has to be able to say so. The workspace's main reference is the one
     * place the client knows this from; it is a DSH internal, so every step is
     * feature detected and a missing reference simply means "not known".
     *
     * @param {object} ctx - browser plugin context.
     * @returns {string|null} the session id on screen, or null when unknown.
     */
    function currentMainSessionId(ctx) {
      try {
        const open = ctx?.get?.("uiWorkspace")?.mainReference?.sessionId;
        return typeof open === "string" && open !== "" ? open : null;
      } catch {
        return null;
      }
    }

    /**
     * Drop this client's own session scopes for the sessions it is about to delete.
     *
     * Navigating the main view away is only half of the release: the session
     * controller keeps a scope per opened session, and that scope is one of the
     * things that keeps the host's runtime holding the session. Closing the
     * scopes lets the host dispose the sessions by itself, which is the
     * difference between "the row stays until DSH restarts" and "the row is
     * gone".
     *
     * The session controller is a DSH internal, so every step is feature
     * detected and every failure is swallowed: a client that cannot close a
     * scope still gets the navigation, and the host's own release still applies.
     *
     * @param {string[]} targets - sessions about to be deleted.
     * @param {object} ctx - browser plugin context.
     * @returns {Promise<number>} how many scopes were closed.
     */
    async function releaseClientScopes(targets, ctx) {
      try {
        const sessions = ctx?.get?.("sessions");
        if (sessions === undefined || sessions === null) return 0;
        // The session the view is showing right now is not ours to close: the
        // navigation above is what hands that one back.
        const main = ctx?.get?.("uiWorkspace")?.mainReference?.sessionId;
        let closed = 0;
        for (const sessionId of targets) {
          if (sessionId === main) continue;
          const scope = typeof sessions.scopes?.get === "function" ? sessions.scopes.get(sessionId) : undefined;
          if (scope !== undefined && typeof sessions.retireScope === "function") {
            try {
              sessions.retireScope(sessionId, scope);
              closed += 1;
              continue;
            } catch {
              /* fall through to the manager's own drop */
            }
          }
          const instance = sessions.manager?.sessions?.get?.(sessionId);
          if (instance !== undefined && typeof sessions.manager?.drop === "function") {
            try {
              await sessions.manager.drop(sessionId, instance);
              closed += 1;
            } catch {
              /* the host's own release still applies */
            }
          }
        }
        return closed;
      } catch {
        return 0;
      }
    }

    /**
     * Drop the client-side tombstone a delete left behind for a restored session.
     *
     * The delete told every client the session was gone, and the client that was
     * showing it kept its instance with `removed` set and its event stream
     * closed. A restored session that reuses that instance answers nothing: the
     * message goes into a dead stream and no error is shown, which is exactly the
     * silence a restored session must not have. Dropping the instance makes the
     * next open build a fresh one.
     *
     * The session controller is a DSH internal, so every step is feature
     * detected and every failure is swallowed: a client that cannot drop the
     * instance still gets the session restored on the host side.
     *
     * @param {string} sessionId - the restored session.
     * @param {object} ctx - browser plugin context.
     * @returns {Promise<boolean>} whether a stale instance was dropped.
     */
    async function releaseStaleSession(sessionId, ctx) {
      try {
        const sessions = ctx?.get?.("sessions");
        if (sessions === undefined || sessions === null) return false;
        const instance = sessions.manager?.sessions?.get?.(sessionId);
        if (instance === undefined || instance.removed !== true) return false;
        const scope = typeof sessions.scopes?.get === "function" ? sessions.scopes.get(sessionId) : undefined;
        if (scope !== undefined && typeof sessions.retireScope === "function") {
          try {
            sessions.retireScope(sessionId, scope);
            return true;
          } catch {
            /* fall through to the manager's own drop */
          }
        }
        if (typeof sessions.manager?.drop === "function") {
          await sessions.manager.drop(sessionId, instance);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    }

    /**
     * The session that was on screen when it was deleted, if this restore
     * brought it back.
     *
     * @param {string[]} restoredIds - the sessions this restore brought back.
     * @returns {string|null} the session to re-open, or null.
     */
    function takeReleasedMainSession(restoredIds) {
      const target = releasedMainSessionId;
      releasedMainSessionId = null;
      if (target === null || !restoredIds.includes(target)) return null;
      return target;
    }

    /**
     * Move a resolved selection into the recycle bin and publish the outcome.
     *
     * Shared by the confirm dialog and the single-session shortcut, so both paths
     * report identically: what was deleted, what failed and why, what was cleared
     * instead of moved, how long it took, and the undo that is the user's only way
     * back.
     *
     * The selection is chunked by the host's batch cap, so a list longer than one
     * request can delete is handled by several requests instead of being refused
     * outright. A refused chunk stops the run and is reported: continuing past it
     * would keep deleting after the user has already been told something is wrong.
     *
     * @param {object} dialogLike - `{plans, selectedIds, titleById, maxBatch}`.
     * @returns {Promise<{ok: true}|{ok: false, message: string}>} the outcome for the caller's UI.
     */
    async function performDelete(dialogLike) {
      const payload = buildDeletePayload(
        dialogLike,
        Object.entries(dialogLike.titleById ?? {}).map(([sessionId, displayTitle]) => ({ sessionId, displayTitle }))
      );
      if (payload.sessionIds.length === 0) return { ok: false, message: "没有可删除的会话" };
      // Remember the session the user was looking at: its client-side instance
      // survives the delete as a tombstone, and the restore has to know which
      // session to hand the view back.
      const mainBefore = currentMainSessionId(ctxRef);
      if (mainBefore !== null && payload.sessionIds.includes(mainBefore)) {
        releasedMainSessionId = mainBefore;
      }
      // Hand the sessions back before asking the host to move them: the main view
      // navigates away, and the session scopes this client opened are closed, so
      // the host's runtime has a reason to let the sessions go.
      releaseOpenTargets(payload.sessionIds, ctxRef);
      await releaseClientScopes(payload.sessionIds, ctxRef);
      const chunks = chunkIds(payload.sessionIds, dialogLike.maxBatch ?? DEFAULT_MAX_BATCH);
      const results = [];
      for (const chunk of chunks) {
        const inside = new Set(chunk);
        const body = {
          ...payload,
          sessionIds: chunk,
          titles: payload.titles.filter((row) => inside.has(row.sessionId))
        };
        const outcome = await callHost("delete", { method: "POST", body }).catch((error) => ({
          ok: false,
          message: String(error?.message ?? error)
        }));
        if (outcome.ok !== true) {
          if (results.length === 0) return { ok: false, message: outcome.message };
          results.push({ ok: false, code: "batch-aborted", message: outcome.message });
          break;
        }
        for (const row of outcome.value?.results ?? []) results.push(row);
      }
      const deleted = results.filter((row) => row?.ok === true).length;
      const failed = results.length - deleted;
      const ids = trashIdsOf(results);
      const reasons = describeFailures(results);
      closeDialog();
      // Navigating away releases the deleted session's client reference, which is
      // what lets the host delete the session the user is looking at.
      refreshBin().catch(() => {});
      refreshSessions(ctxRef).catch(() => {});
      const rows = results;
      const forcedCount = rows.filter((row) => row?.forced === true).length;
      // A row whose files were already gone is cleared from the list instead of
      // being moved, and saying "moved to the bin" about it would be a lie.
      const cleanedCount = rows.filter((row) => row?.cleaned === true).length;
      // Only the rows that really landed in the bin are deletions. A cleared row
      // is `ok: true` as well, and counting it as a deletion made the summary
      // disagree with the undo list, which can only name the trashed ones.
      const trashedCount = rows.filter(
        (row) => row?.ok === true && typeof row?.trashId === "string" && row.trashId !== ""
      ).length;
      // A leftover the runtime refused to let go of: it is archived (so the
      // default view no longer draws it) but it is still there, and the user
      // has to be told what makes it go away.
      const residueRows = rows.filter((row) => row?.residue === true);
      const residueCount = residueRows.length;
      // A residue whose files are in the bin is a different fact from one whose
      // files are gone for good: the first can be restored, the second cannot.
      const residueTrashedCount = residueRows.filter(
        (row) => typeof row?.trashId === "string" && row.trashId !== ""
      ).length;
      const residueGoneCount = residueCount - residueTrashedCount;
      const timing = deleteTimings(rows);
      // A failed rollback leaves the session hidden in the archive while its files
      // are still on disk; that has to be said out loud, not only logged.
      const rollbackFailed = rows.filter(
        (row) => Array.isArray(row?.cleanupFailures) && row.cleanupFailures.includes("unarchive")
      ).length;
      // A scheduled task aimed at a deleted session is removed with it, and the
      // user is not asked first (only work running right now earns a dialog). So
      // the result has to say it: an undo restores the session, not the tasks.
      const deletedIds = new Set(
        rows.filter((row) => row?.ok === true && typeof row?.sessionId === "string").map((row) => row.sessionId)
      );
      const scheduledGone = (Array.isArray(dialogLike?.plans) ? dialogLike.plans : [])
        .filter((plan) => deletedIds.has(plan.sessionId))
        .reduce((sum, plan) => sum + scheduledDeliveries(plan), 0);
      const notes = [];
      // Residue first: a leftover row is the fact the user has to act on, and
      // the forced-delete line would only repeat it in a vaguer way. The two
      // kinds of residue get their own line, because the files of one of them
      // are still recoverable and the files of the other are not.
      if (residueTrashedCount > 0) notes.push(activeT("notice.residueTrashed", { count: residueTrashedCount }));
      if (residueGoneCount > 0) notes.push(activeT("notice.residue", { count: residueGoneCount }));
      if (residueCount === 0 && forcedCount > 0) notes.push(activeT("notice.forced", { count: forcedCount }));
      if (cleanedCount > 0 && cleanedCount + trashedCount < rows.length) {
        notes.push(activeT("notice.cleaned", { count: cleanedCount }));
      }
      if (rollbackFailed > 0) notes.push(activeT("notice.unarchiveFailed", { count: rollbackFailed }));
      if (scheduledGone > 0) notes.push(activeT("notice.scheduledGone", { count: scheduledGone }));
      if (timing !== null) notes.push(activeT("notice.slow", timing));
      const detail = notes.length === 0 ? null : notes.join(activeT("notice.join"));
      storeInstance.actions.setNotice({
        // The headline stays short and the explanation lives in the detail line:
        // a toast that repeats the same sentence twice reads like a glitch.
        text:
          failed > 0
            ? `${activeT("dialog.result.deleted", { count: trashedCount + cleanedCount })}；${activeT("dialog.result.failed", { count: failed })}${
                reasons === "" ? "" : `（${reasons}）`
              }`
            : cleanedCount > 0 && trashedCount === 0
              ? activeT("notice.cleaned", { count: cleanedCount })
              : trashedCount === 1
                ? activeT("notice.trashed")
                : activeT("notice.trashedMany", { count: trashedCount }),
        detail,
        tone: failed > 0 ? "warning" : "success",
        undo: ids.length > 0 ? { trashIds: ids } : null
      });
      return { ok: true };
    }

    /**
     * Apply the dialog: release what this view holds, then move the selection into
     * the recycle bin, reporting per-session failures instead of hiding them.
     *
     * @returns {Promise<void>} resolves once the dialog settles.
     */
    async function confirmDelete() {
      const dialog = storeInstance.getSnapshot().dialog;
      if (dialog === null) return;
      storeInstance.actions.patchDialog({ pending: true, error: null });
      const result = await performDelete(dialog);
      if (result.ok !== true) storeInstance.actions.patchDialog({ pending: false, error: result.message });
    }

    /**
     * The host's batch cap for bin mutations, as the last listing reported it.
     *
     * The cap belongs to the host: it refuses a request carrying more ids than
     * it accepts, so a selection longer than the cap has to travel in several
     * requests — the same way the delete path already does it. Falling back to
     * the default keeps the panel working against a host half that predates the
     * cap in the listing answer.
     *
     * @returns {number} the largest number of ids one request may carry.
     */
    function binMaxBatch() {
      const configured = Number(storeInstance.getSnapshot().bin?.maxBatch);
      return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_MAX_BATCH;
    }

    /**
     * Restore trashed sessions and refresh both the bin and the session list.
     *
     * The selection is sent in as many requests as the host's cap needs, so a bin
     * holding more items than one request accepts is fully restorable instead of
     * being refused as a whole.
     *
     * @param {string[]} trashIds - items to restore.
     * @returns {Promise<void>} resolves once state is published.
     */
    async function restoreSelected(trashIds) {
      if (!Array.isArray(trashIds) || trashIds.length === 0) return;
      const results = [];
      let restored = 0;
      let failed = 0;
      let refusal = null;
      for (const chunk of chunkIds(trashIds, binMaxBatch())) {
        const outcome = await callHost("restore", { method: "POST", body: { trashIds: chunk } }).catch((error) => ({
          ok: false,
          message: String(error?.message ?? error)
        }));
        if (outcome.ok !== true) {
          refusal = outcome.message;
          break;
        }
        for (const row of outcome.value?.results ?? []) results.push(row);
        restored += Number(outcome.value?.restored ?? 0);
        failed += Number(outcome.value?.failed ?? 0);
      }
      // A restored session has to come back as a usable one: the delete left a
      // tombstone instance behind in this client, and a session behind a
      // tombstone answers nothing.
      const restoredIds = results
        .filter((row) => row?.ok === true && typeof row.sessionId === "string" && row.sessionId !== "")
        .map((row) => row.sessionId);
      for (const sessionId of restoredIds) {
        await releaseStaleSession(sessionId, ctxRef);
      }
      // The session that was on screen when it was deleted goes back on screen,
      // so the restore ends where the delete interrupted the user.
      const reopen = takeReleasedMainSession(restoredIds);
      if (reopen !== null) {
        try {
          ctxRef?.get?.("uiWorkspace")?.openSession?.(reopen);
        } catch {
          /* the list refresh still shows the session */
        }
      }
      // Whatever was already restored is reported even when a later chunk was
      // refused: those items are back, and the user is the only one who can undo
      // the rest.
      const reasons = describeFailures(results);
      // A session that came back on disk but not in the runtime cannot be talked
      // to until DSH restarts, so the notice says so instead of claiming a
      // success the user will not feel.
      const notLive = results.filter((row) => row?.ok === true && row.revived === false);
      if (restored > 0 || failed > 0) {
        let text =
          failed > 0
            ? `${activeT("dialog.result.restored", { count: restored })}；${activeT("dialog.result.failed", { count: failed })}${
                reasons === "" ? "" : `（${reasons}）`
              }`
            : activeT("dialog.result.restored", { count: restored });
        if (notLive.length > 0) {
          const reason =
            notLive.map((row) => row.reviveMessage ?? row.reviveCode ?? "").find((value) => value !== "") ?? "";
          text += `；${activeT("notice.restoreNotLive", { count: notLive.length, reason })}`;
        }
        storeInstance.actions.setNotice({
          text,
          tone: failed > 0 || notLive.length > 0 ? "warning" : "success",
          undo: null
        });
      }
      if (refusal !== null) {
        storeInstance.actions.patchBin({ error: refusal });
        return;
      }
      storeInstance.actions.patchBin({ selected: [] });
      await refreshBin().catch(() => {});
      await refreshSessions(ctxRef);
    }

    /** Reissue the restore that the notice's undo action offers. */
    async function undoNotice(notice) {
      const trashIds = notice?.undo?.trashIds ?? [];
      storeInstance.actions.setNotice(null);
      await restoreSelected(trashIds);
    }

    /**
     * Purge the selected items. The dialog's confirm button is the consent, so the
     * request carries `acknowledge: true` without a separate checkbox step; the
     * host still refuses any request that arrives without it.
     *
     * Like the restore, the selection travels in as many requests as the host's
     * cap needs, so purging more items than one request accepts is possible.
     *
     * @returns {Promise<void>} resolves once state is published.
     */
    async function confirmPurge() {
      const purge = storeInstance.getSnapshot().purge;
      if (purge === null || purge.pending === true) return;
      if (!Array.isArray(purge.trashIds) || purge.trashIds.length === 0) return;
      storeInstance.actions.patchPurge({ pending: true, error: null });
      let purged = 0;
      let freed = 0;
      let refusal = null;
      for (const chunk of chunkIds(purge.trashIds, binMaxBatch())) {
        const outcome = await callHost("purge", {
          method: "POST",
          body: { trashIds: chunk, acknowledge: true }
        }).catch((error) => ({ ok: false, message: String(error?.message ?? error) }));
        if (outcome.ok !== true) {
          refusal = outcome.message;
          break;
        }
        purged += Number(outcome.value?.purged ?? 0);
        freed += Number(outcome.value?.freedBytes ?? 0);
      }
      if (refusal !== null) {
        storeInstance.actions.patchPurge({ pending: false, error: refusal });
        return;
      }
      storeInstance.actions.setPurge(null);
      storeInstance.actions.setNotice({
        text: activeT("dialog.result.purged", { count: purged, size: formatBytes(freed) }),
        tone: "success",
        undo: null
      });
      storeInstance.actions.patchBin({ selected: [] });
      await refreshBin().catch(() => {});
    }

    /**
     * Reload the recycle bin and its log.
     * @returns {Promise<void>} resolves once the store reflects the host.
     */
    async function refreshBin() {
      storeInstance.actions.patchBin({ status: "loading", error: null });
      try {
        const [list, log] = await Promise.all([callHost("list"), callHost("log?limit=50")]);
        if (list.ok !== true) {
          storeInstance.actions.patchBin({ status: "error", error: list.message });
          return;
        }
        storeInstance.actions.patchBin({
          status: "ready",
          items: list.value?.items ?? [],
          broken: list.value?.broken ?? [],
          stats: list.value?.stats ?? null,
          error: null,
          // The host's batch cap, so a selection longer than one request is sent
          // in several requests instead of being refused wholesale.
          maxBatch: Number(list.value?.maxBatch) > 0 ? Number(list.value.maxBatch) : DEFAULT_MAX_BATCH,
          log: log.ok === true ? (log.value?.records ?? []) : []
        });
      } catch (error) {
        // The refresh button is disabled while the bin is "loading", so a rejected
        // request that left the status alone would freeze the whole panel.
        storeInstance.actions.patchBin({ status: "error", error: String(error?.message ?? error) });
      }
    }

    /**
     * Ask the session service to re-read its list so a deleted or restored row
     * appears or disappears without a page reload.
     *
     * @param {object} ctx - browser plugin context.
     * @returns {Promise<void>} resolves once the refresh settles.
     */
    async function refreshSessions(ctx) {
      try {
        // The client `sessions` service exposes `refresh()`; `refreshList()` is an
        // internal method of its sub-manager, so calling only that was a no-op.
        const sessions = ctx?.get("sessions");
        if (typeof sessions?.refresh === "function") await sessions.refresh();
        else if (typeof sessions?.refreshList === "function") await sessions.refreshList();
      } catch {
        /* the list refreshes on its own schedule; this is an accelerant */
      }
    }

    /**
     * Open the recycle-bin panel in the main area.
     * @returns {void}
     */
    function openBinPanel() {
      try {
        ctxRef?.get("layout")?.selectPanel?.(PANEL_ID);
      } catch {
        /* without a layout service the sidebar entry still opens it */
      }
    }

    /**
     * The id of the panel the main area currently shows.
     *
     * `layout.panelInfo` is the shell's shared selection state, so the menu row
     * can mark itself as current exactly when the recycle bin is the open panel.
     *
     * @returns {string|null} the active panel id, or null when it is unknown.
     */
    function useActivePanelId() {
      const [activePanelId, setActivePanelId] = useState(null);
      useEffect(() => {
        const source = ctxRef?.get?.("layout")?.panelInfo;
        if (!source || typeof source.getSnapshot !== "function") return undefined;
        const read = () => {
          const snapshot = source.getSnapshot();
          setActivePanelId(snapshot?.activePanelId ?? null);
        };
        read();
        if (typeof source.subscribe !== "function") return undefined;
        const unsubscribe = source.subscribe(read);
        return typeof unsubscribe === "function" ? unsubscribe : undefined;
      }, []);
      return activePanelId;
    }

    /**
     * The 回收站 row inside the sidebar's 更多 menu.
     *
     * The shell renders every `sidebar.panellist.actions` entry as a menu row and
     * hands it the owner's dismissal callback. Selecting the row closes the menu
     * and selects the panel through the layout service — the panel list used to
     * do that, but it also drew a permanent sidebar row.
     *
     * @param {{onDismiss?: () => void}} props - owner props from the 更多 menu.
     * @returns {any} the menu row.
     */
    function TrashMoreMenuItem(props) {
      const onDismiss = props?.onDismiss;
      const activePanelId = useActivePanelId();
      const isCurrent = activePanelId === PANEL_ID;
      return h(
        MenuItemButton,
        {
          icon: h(IconTrashOutlineRegular, { size: 16 }),
          current: isCurrent,
          onSelect: () => {
            try {
              onDismiss?.();
            } catch {
              /* closing the menu is best effort; the panel still opens */
            }
            openBinPanel();
          }
        },
        h("span", { className: "dsh-trash-moreLabel" }, [
          h("span", { className: "dsh-trash-moreTitle", key: "title" }, activeT("panel.title")),
          isCurrent
            ? h(IconCheckOutlineRegular, { size: 16, className: "dsh-trash-moreCheck", key: "check" })
            : null
        ])
      );
    }

    //#endregion

    //#region plugin body

    /** The bound translation function, replaced when `apply` runs. */
    let activeT = (key) => key;
    /** The live context, used only for ungated `ctx.get(service)` lookups. */
    let ctxRef = null;
    /**
     * The session the view was showing when it was deleted.
     *
     * Deleting the session on screen leaves its client-side instance behind as a
     * tombstone: it is flagged `removed` and its event stream is closed. A
     * restore that reuses that instance swallows every message the user sends,
     * so the id is remembered here and the restore hands the view a fresh
     * instance instead.
     * @type {string|null}
     */
    let releasedMainSessionId = null;
    /** Whether the dictionaries were registered already (register() rejects repeats). */
    let dictionariesInstalled = false;

    /**
     * Register this plugin's dictionaries and bind `t`.
     *
     * This must run inside a scope that declares `locale`. Cordis gates service
     * *property* access on the reading fiber's inject map, so touching
     * `ctx.locale` from an entry whose exported `inject` is `[]` throws
     * `cannot get property "locale" without inject`; that would fail this entry's
     * fiber and make DSH's boot audit fail the whole page. `ctx.get(name)` is not
     * gated, but `locale.register`/`bind` are reached through the scope instead.
     *
     * @param {object} scope - a context with `locale` injected.
     */
    function installDictionaries(scope) {
      if (dictionariesInstalled) {
        activeT = scope.locale.bind(NS);
        return;
      }
      dictionariesInstalled = true;
      scope.effect(() => scope.locale.register(NS, { zh, en }), "session-trash: dictionaries");
      activeT = scope.locale.bind(NS);
    }

    /**
     * Client plugin body: register the dictionaries, then the four surfaces.
     *
     * The service acquisition is split so the destructive action keeps working in
     * a composition without a layout service: menu rows and dialogs need only
     * `slots` + `locale`, while the recycle-bin panel additionally needs `layout`.
     *
     * @param {object} ctx - browser plugin context.
     */
    /**
     * Mount one slot contribution behind a guard.
     *
     * Slots are mounted per-surface: the delete rows must survive a viewer
     * problem, and vice versa. A slot that is missing in this composition, or
     * that throws while its registration resolves, therefore takes down only
     * its own surface instead of the whole entry.
     *
     * @param {object} scope - injected context providing `slots`.
     * @param {string} name - the slot to inject into.
     * @param {Function} register - generator body yielding `slots.register` calls.
     */
    function mountSlot(scope, name, register) {
      try {
        scope.slots.inject(name, register);
      } catch (error) {
        if (typeof console !== "undefined" && typeof console.warn === "function") {
          console.warn(`session-trash: slot ${name} unavailable`, error);
        }
      }
    }

    /**
     * Client plugin body: register the dictionaries, then the surfaces.
     *
     * The service acquisition is split so the destructive action keeps working in
     * a composition without a layout service: menu rows and dialogs need only
     * `slots` + `locale`, while the recycle-bin panel additionally needs `layout`.
     *
     * The delete surfaces and the viewer surfaces mount in **separate scopes**:
     * the viewer is a convenience feature, and a failure there must never remove
     * the delete rows from the session menu.
     *
     * @param {object} ctx - browser plugin context.
     */
    function apply(ctx) {
      ctxRef = ctx;

      const core = ["slots", "locale"];
      const withPanel = ["slots", "locale", "layout"];

      // Destructive surfaces first, in their own scope: nothing the viewer does
      // can unmount them.
      ctx.inject(core, (scope) => {
        installDictionaries(scope);
        // Menu rows only need the parent slot's inherited hooks plus `t`; they
        // raise verbs through module scope, so no per-entry inject is needed.
        mountSlot(scope, "sidebar.workspaces.session.menu.item", function* () {
          yield scope.slots.register(
            {
              name: "sidebar.workspaces.session.menu.item",
              id: "session-trash.delete",
              order: ORDER_SINGLE,
              locale: NS
            },
            SessionTrashMenuItem
          );
          yield scope.slots.register(
            {
              name: "sidebar.workspaces.session.menu.item",
              id: "session-trash.delete-batch",
              order: ORDER_BATCH,
              locale: NS
            },
            BatchTrashMenuItem
          );
        });
        mountSlot(scope, "shell.overlay", function* () {
          yield scope.slots.register(
            {
              name: "shell.overlay",
              id: "session-trash.overlays",
              locale: NS,
              store: storeSeat
            },
            TrashOverlays
          );
        });
        // The recycle bin's own row in the sidebar's 更多 menu; root scope, so it
        // stays reachable on the New Session screen where no Session header exists.
        mountSlot(scope, "sidebar.panellist.actions", function* () {
          yield scope.slots.register(
            {
              name: "sidebar.panellist.actions",
              id: "session-trash.more",
              order: MORE_MENU_ORDER,
              locale: NS,
              store: storeSeat
            },
            TrashMoreMenuItem
          );
        });
      });

      // The viewer's own surface, on its own scope.
      ctx.inject(core, (scope) => {
        installDictionaries(scope);
        // The 「进行中」 button: session-scoped, since it drops a list over the
        // conversation and needs the header it hangs from.
        mountSlot(scope, "conversation.session.header.utilities", function* () {
          yield scope.slots.register(
            {
              name: "conversation.session.header.utilities",
              id: "session-trash.viewer",
              order: VIEWER_BUTTON_ORDER,
              locale: NS,
              store: storeSeatSession
            },
            ActivityMenu
          );
        });
      });

      ctx.inject(withPanel, (scope) => {
        installDictionaries(scope);
        mountSlot(scope, "main", function* () {
          yield scope.slots.register(
            {
              name: "main",
              key: PANEL_ID,
              locale: NS,
              store: storeSeat
            },
            TrashPanel
          );
        });
      });
    }

    /**
     * Exported `[]` on purpose: every service this module needs is acquired with
     * `ctx.inject` inside {@link apply}, so this entry always reaches the active
     * state and can never stall the shell's boot audit on a missing service.
     */
    const inject = [];

    exports.apply = apply;
    exports.inject = inject;
    exports.NS = NS;
    exports.PANEL_ID = PANEL_ID;
    // Test-only surface: the pure helpers, so they can be exercised without a DOM.
    exports.__test = {
      formatBytes,
      formatAge,
      isDeletable,
      needsConsent,
      needsForce,
      needsRelease,
      activityRows,
      liveWorkFamilies,
      scheduledDeliveries,
      hasScheduledDelivery,
      consentTag,
      summarizeSelection,
      canAdvance,
      deleteTimings,
      chunkIds,
      isQuickDelete,
      buildDeletePayload,
      readEnvelope,
      batchCandidates,
      batchVisiblePlans,
      workspaceKey,
      workspaceName,
      partitionPlans,
      toggleCollapsed,
      groupSelection,
      viewerWindowStart,
      viewerStatusOf,
      viewerAttention,
      viewerRank,
      viewerVisible,
      viewerEntry,
      viewerRowOrder,
      viewerGroups,
      viewerAttentionCount,
      formatViewerAge,
      viewerLabel,
      viewerTone,
      loadViewerSeen,
      markViewerSeen,
      markViewerSeenFromSelection,
      viewerSelectionSource,
      VIEWER_SEEN_KEY,
      ViewerList,
      ActivityMenu,
      DeletePickStep,
      DeleteConsequences,
      DialogShell,
      storeHandle,
      storeInstance,
      openDeleteDialog: (request, ctx) => openDeleteDialog(request, ctx),
      closeDialog,
      confirmDelete,
      restoreSelected,
      confirmPurge,
      refreshBin,
      refreshSessions,
      sessionRows,
      trashIdsOf,
      describeFailures,
      releaseOpenTargets,
      releaseClientScopes,
      isGone,
      isResidue,
      dictionaries: { zh, en },
      setContext: (ctx) => {
        ctxRef = ctx;
      },
      setTranslator: (t) => {
        activeT = t;
      }
    };
    return module.exports;
  }
});

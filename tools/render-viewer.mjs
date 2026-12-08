/**
 * Render the `进行中` button and its dropped-down list with the real React.
 *
 * The popover is the one surface whose value is entirely visual: 340px wide, token
 * colours, grouped rows, a chip row. The plugin's own tests render through a stub
 * React and assert structure, not looks — so this tool builds a realistic
 * cross-Workspace dataset, renders the header button and the list through a real
 * React, and writes a standalone page with the plugin's own stylesheet.
 *
 * ```sh
 * node tools/render-viewer.mjs            # writes /tmp/viewer.html + dark variant
 * ```
 *
 * Open the file in a browser (or screenshot it) to see exactly what the panel
 * draws. It is a development tool: `npm test` does not run it.
 */

import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(here, "..", "lib", "client.js");

/**
 * Where to find a React to render with.
 *
 * The plugin itself has no dependencies — the platform provides React at run
 * time — so this tool borrows one from wherever the machine happens to keep it.
 * `DSH_REACT_MODULES` wins; otherwise any `~/.dsh/plugin-test-deps/*` checkout
 * with react + react-dom will do.
 *
 * @returns {string} the node_modules directory that holds react.
 */
function resolveReactModules() {
  const candidates = [];
  if (process.env.DSH_REACT_MODULES !== undefined && process.env.DSH_REACT_MODULES !== "") {
    candidates.push(process.env.DSH_REACT_MODULES);
  }
  const depsRoot = path.join(process.env.HOME ?? "", ".dsh", "plugin-test-deps");
  try {
    for (const entry of fsSync.readdirSync(depsRoot)) {
      candidates.push(path.join(depsRoot, entry, "node_modules"));
    }
  } catch {
    /* no test deps on this machine */
  }
  for (const candidate of candidates) {
    if (fsSync.existsSync(path.join(candidate, "react")) && fsSync.existsSync(path.join(candidate, "react-dom"))) {
      return candidate;
    }
  }
  throw new Error("no React found — set DSH_REACT_MODULES to a node_modules directory that has react and react-dom");
}

const DEPS = resolveReactModules();
const require_ = createRequire(`${DEPS}/`);
const React = require_("react");
const ReactDOMServer = require_("react-dom/server");

/** The primitives, drawn as plain HTML — enough to see the shape and weight. */
function primitives() {
  /** A real glyph for the two icons the viewer uses, so the preview reads truthfully. */
  const glyph = (name, props) => {
    const paths = {
      IconFlatList: ["M2.5 4h11", "M2.5 8h11", "M2.5 12h11"],
      IconClose: ["M4 4l8 8", "M12 4l-8 8"],
      IconCheck: ["M3 8.5l3 3 7-7"]
    }[name];
    if (paths === undefined) return React.createElement("span", { "data-primitive": name, "data-size": props?.size }, name);
    return React.createElement(
      "svg",
      { "data-primitive": name, width: props?.size ?? 16, height: props?.size ?? 16, viewBox: "0 0 16 16",
        fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", style: { display: "block" } },
      paths.map((d) => React.createElement("path", { d, key: d }))
    );
  };
  const icon = (name) => (props) => glyph(name, props);
  const passthrough = (name) => (props) =>
    React.createElement("div", { "data-primitive": name, className: props?.className }, props?.children);
  return new Proxy(
    {
      Checkbox: passthrough("Checkbox"),
      Button: (props) => React.createElement("button", { "data-primitive": "Button", type: "button" }, props?.children),
      Tag: (props) => React.createElement("span", { "data-primitive": "Tag" }, props?.children),
      Modal: passthrough("Modal"),
      Tooltip: passthrough("Tooltip"),
      Toast: () => null,
      MenuItemButton: (props) =>
        React.createElement(
          "div",
          { "data-primitive": "MenuItemButton", "data-current": String(props?.current === true) },
          props?.icon ?? null,
          props?.children ?? null
        ),
      IconFlatListOutlineRegular: icon("IconFlatList"),
      IconCloseOutlineRegular: icon("IconClose"),
      IconCheckOutlineRegular: icon("IconCheck")
    },
    {
      get: (target, name) => {
        if (typeof name !== "string") return undefined;
        if (name in target) return target[name];
        target[name] = icon(String(name));
        return target[name];
      }
    }
  );
}

/** A store good enough for the viewer: state plus patchViewer. */
function clientStore() {
  return {
    defineStore(decl) {
      return {
        spec: decl,
        create() {
          let state = decl.init();
          const listeners = new Set();
          const actions = {};
          for (const key of Object.keys(decl.actions)) {
            actions[key] = (...params) => {
              const draft = structuredClone(state);
              decl.actions[key](draft, ...params);
              state = draft;
              for (const listener of listeners) listener();
            };
          }
          return {
            actions,
            getSnapshot: () => state,
            subscribe: (listener) => {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
            store: {},
            clearPersisted: () => {}
          };
        }
      };
    }
  };
}

const source = await fs.readFile(BUNDLE, "utf8");
let registration = null;
globalThis.window = { __ModuleLoader__: { load: (entry) => { registration = entry; } } };
vm.runInThisContext(source, { filename: BUNDLE });
const modules = {
  react: React,
  "@deepseek-ai/dsh-client-ui-primitives": primitives(),
  "@deepseek-ai/dsh-client-store": clientStore()
};
const exports = registration.factory((specifier) => {
  if (!(specifier in modules)) throw new Error(`no stub for ${specifier}`);
  return modules[specifier];
});

const { ActivityMenu, storeInstance, dictionaries } = exports.__test;
const t = (key, params) => {
  const template = dictionaries.zh[key] ?? key;
  return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
};

const now = Date.now();
const minute = 60_000;

/**
 * Two Workspaces with real-looking Sessions: one waiting on an approval, one
 * running, one with an unread completion, two merely recent, one old enough that
 * only 「全部」 shows it, and one outside every Workspace (the ungrouped tail).
 */
const workspaces = [
  {
    workspaceId: "ws-alpha",
    title: "dsh-session-trash",
    path: "/Users/example/workspace/dsh-session-trash",
    sessionIds: ["s-approval", "s-running", "s-old"]
  },
  {
    workspaceId: "ws-beta",
    title: "plugin-autoupdate",
    path: "/Users/example/.dsh/plugins/plugin-autoupdate",
    sessionIds: ["s-unread", "s-recent"]
  }
];
const byId = {
  "s-approval": { id: "s-approval", displayTitle: "修一下废弃 API 的别名迁移", cwd: workspaces[0].path, updatedAt: now - 3 * minute, running: false, blank: false, retainedBy: { mainView: 1 } },
  "s-running": { id: "s-running", displayTitle: "把右侧会话总览加进来", cwd: workspaces[0].path, updatedAt: now - 12 * minute, running: true, blank: false, retainedBy: {} },
  "s-old": { id: "s-old", displayTitle: "回收站保留期的判定口径", cwd: workspaces[0].path, updatedAt: now - 5 * 60 * minute, running: false, blank: false, retainedBy: {} },
  "s-unread": { id: "s-unread", displayTitle: "周更跑批：三个仓的干净检查", cwd: workspaces[1].path, updatedAt: now - 40 * minute, running: false, blank: false, retainedBy: {} },
  "s-recent": { id: "s-recent", displayTitle: "override 依赖集合变化就重装", cwd: workspaces[1].path, updatedAt: now - 75 * minute, running: false, blank: false, retainedBy: {} },
  "s-stray": { id: "s-stray", displayTitle: "没有工作区的一次临时试验", cwd: "/tmp/scratch", updatedAt: now - 8 * minute, running: false, blank: false, retainedBy: {} }
};
const statuses = new Map([
  ["s-approval", { running: false, pendingInteraction: { key: "approval-1", kind: "approval", sessionId: "s-approval" }, completionUnread: false }],
  ["s-running", { running: true, pendingInteraction: undefined, completionUnread: false }],
  ["s-unread", { running: false, pendingInteraction: undefined, completionUnread: true }]
]);
const staticSource = (value) => ({ getSnapshot: () => value, subscribe: () => () => {} });
exports.__test.setContext({
  get: (name) => {
    if (name === "sessions") return { list: staticSource({ ids: Object.keys(byId), byId }) };
    if (name === "workspaces") return { list: staticSource({ items: workspaces, archivedSessionIds: [] }) };
    if (name === "uiSession") return { sessionStatus: staticSource(statuses) };
    if (name === "uiWorkspace") return { mainReference: { sessionId: "s-approval" }, openSession: () => {} };
    return undefined;
  }
});

const useStore = (selector) => (typeof selector === "function" ? selector(storeInstance.getSnapshot()) : storeInstance.getSnapshot());

// Closed: the header button on its own.
storeInstance.actions.patchViewer({ open: false, scope: "2h", query: "" });
const closedHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(ActivityMenu, { useStore, t }));

// Open: the button plus the dropped list. A static render cannot measure the
// anchor, so the page pins the panel under the button itself.
storeInstance.actions.patchViewer({ open: true });
const openHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(ActivityMenu, { useStore, t }));
storeInstance.actions.patchViewer({ scope: "yesterday" });
const allHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(ActivityMenu, { useStore, t }));
storeInstance.actions.patchViewer({ scope: "2h", query: "总览" });
const searchHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(ActivityMenu, { useStore, t }));
storeInstance.actions.patchViewer({ query: "不存在的关键词" });
const emptyHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(ActivityMenu, { useStore, t }));
storeInstance.actions.patchViewer({ scope: "2h", query: "" });

const cssMatch = source.match(/const CSS = `([\s\S]*?)`;/);
const pluginCss = cssMatch === null ? "" : cssMatch[1];
const tokens = (dark) => (dark
  ? `--dsw-alias-label-primary:#f2f2f4; --dsw-alias-label-secondary:#c3c3cc; --dsw-alias-label-tertiary:#8b8b96;
     --dsw-alias-bg-layer-1:#1f1f24; --dsw-alias-bg-layer-0:#141418; --dsw-alias-border-l3:#33333c;
     --dsw-alias-interactive-bg-hover:#2b2b33; --dsw-radius-md:8px; --dsw-radius-sm:5px;
     --dsw-font-xs-13:13px; --dsw-focus-ring-width:2px; --dsw-focus-ring-color:#4c8dff;`
  : `--dsw-alias-label-primary:#1b1b1f; --dsw-alias-label-secondary:#4a4a52; --dsw-alias-label-tertiary:#8a8a93;
     --dsw-alias-bg-layer-1:#ffffff; --dsw-alias-bg-layer-0:#f4f4f6; --dsw-alias-border-l3:#e2e2e7;
     --dsw-alias-interactive-bg-hover:#f0f0f3; --dsw-radius-md:8px; --dsw-radius-sm:5px;
     --dsw-font-xs-13:13px; --dsw-focus-ring-width:2px; --dsw-focus-ring-color:#4c8dff;`);

const shell = `<!doctype html><meta charset="utf-8"><style>
:root { TOKENS }
html, body { margin: 0; }
body { font-family: -apple-system, system-ui, "PingFang SC", sans-serif; font-size: 13px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-0); padding: 24px; }
.row { margin-bottom: 26px; }
.row h3 { margin: 0 0 8px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.frame { position: relative; overflow: hidden; max-width: 620px; border: 1px solid var(--dsw-alias-border-l3); border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1); }
.frame .dsh-trash-nowPanel { position: static; margin: 8px 12px 12px auto; }
.frame .dsh-trash-now { margin-left: auto; }
.frame .dsh-trash-nowScrim { display: none; }
.bar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l3); font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.bar .title { margin-right: auto; }
.bar .stub { width: 22px; height: 22px; border-radius: 5px; background: var(--dsw-alias-interactive-bg-hover); }
PLUGIN_CSS
</style><body>BODY</body>`;

// The button sits at the header's right edge; the panel is right-aligned under it.
const row = (label, html) => `<div class="row"><h3>${label}</h3><div class="frame"><div class="bar"><span class="title">会话标题</span><span class="stub">分享</span><span class="stub">•••</span>${html}</div></div></div>`;

const page = (dark) => shell
  .replace("TOKENS", tokens(dark))
  .replace("PLUGIN_CSS", pluginCss)
  .replace("BODY", [
    row("关闭：头部右侧的「进行中」按钮", closedHtml),
    row("点开：列表在按钮下方落下，正文留在原地", openHtml),
    row("切到「昨天」：今天 + 昨天的会话都回来", allHtml),
    row("搜索「总览」", searchHtml),
    row("搜不到时：空状态", emptyHtml)
  ].join("\n"));

await fs.writeFile("/tmp/viewer.html", page(false));
await fs.writeFile("/tmp/viewer-dark.html", page(true));
console.log("wrote /tmp/viewer.html and /tmp/viewer-dark.html");
console.log("closed has panel:", /dsh-trash-nowPanel/.test(closedHtml));
console.log("open has rows:", (openHtml.match(/dsh-trash-viewerRow"/g) ?? []).length);
console.log("all has rows:", (allHtml.match(/dsh-trash-viewerRow"/g) ?? []).length);
console.log("search has rows:", (searchHtml.match(/dsh-trash-viewerRow"/g) ?? []).length);
console.log("empty state:", emptyHtml.includes(dictionaries.zh["viewer.noMatch"]));

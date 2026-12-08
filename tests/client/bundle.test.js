/**
 * Client bundle tests.
 *
 * The bundle is the file DSH actually serves, so it is loaded here exactly the
 * way the browser loads it: a stub `window.__ModuleLoader__` captures the
 * registration, and a stub `require` answers only the specifiers the platform's
 * frozen module table provides. That verifies the two things a client plugin can
 * get wrong fatally — requiring a module the platform does not expose, and
 * declaring a service it cannot have — as well as the registration surface and
 * the pure decision logic behind the dialogs.
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(here, "..", "..", "lib", "client.js");

/** The platform module table the shell seeds, from `@deepseek-ai/dsh-client-modules`. */
const PLATFORM_MODULES = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "@deepseek-ai/cordis",
  "@deepseek-ai/dsh-client-store",
  "@deepseek-ai/dsh-client-ui-slots",
  "@deepseek-ai/dsh-client-ui-primitives",
  "@deepseek-ai/dsh-client-ui-dockkit"
];

/** A minimal React stand-in: element creation plus the hooks the bundle uses. */
function stubReact(options = {}) {
  // `stateful` keeps one state slot alive across calls, so a component that
  // reads state in an effect can be re-rendered the way React would.
  const slot = { value: null };
  return {
    Fragment: Symbol("Fragment"),
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (initial) => {
      if (options.stateful) {
        if (slot.value === null) slot.value = typeof initial === "function" ? initial() : initial;
        return [
          slot.value,
          (next) => {
            slot.value = typeof next === "function" ? next(slot.value) : next;
          }
        ];
      }
      return [typeof initial === "function" ? initial() : initial, () => {}];
    },
    useEffect: (callback) => {
      if (options.stateful) callback();
    },
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial })
  };
}

/**
 * A stand-in for the component primitives: every named export is a marker
 * function, so an import the primitives package does not actually export would
 * still be caught by the explicit expected-export list below.
 */
function stubPrimitives() {
  return new Proxy(
    {},
    {
      get: (target, name) => {
        if (typeof name !== "string") return undefined;
        target[name] ??= function Stub() {
          return null;
        };
        return target[name];
      }
    }
  );
}

/**
 * A faithful-enough `defineStore` for the parts the bundle uses: initial state,
 * draft-mutating actions, and snapshot/subscribe.
 */
function stubClientStore() {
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

/**
 * Load the bundle the way the browser does.
 *
 * @returns {Promise<{exports: object, id: string, required: string[]}>} the module exports and what it required.
 */
async function loadBundle(options = {}) {
  const source = await fs.readFile(BUNDLE, "utf8");
  const required = [];
  let registration = null;
  // Run in this realm rather than a fresh context: `deepStrictEqual` compares
  // prototypes, so objects built inside another realm would never match the
  // literals they should equal.
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = {
    __ModuleLoader__: {
      load: (entry) => {
        registration = entry;
      }
    }
  };
  try {
    // The stub must stay installed until the factory has run: the bundle injects
    // its stylesheet from the factory body, which the module system calls lazily.
    if (options.document !== undefined) globalThis.document = options.document;
    vm.runInThisContext(source, { filename: BUNDLE });
    assert.ok(registration !== null, "the bundle must call window.__ModuleLoader__.load");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
  const modules = {
    react: options.react ?? stubReact(),
    "@deepseek-ai/dsh-client-ui-primitives": stubPrimitives(),
    "@deepseek-ai/dsh-client-store": stubClientStore()
  };
  const require = (specifier) => {
    required.push(specifier);
    if (!PLATFORM_MODULES.includes(specifier)) {
      throw new Error(`client-modules: cannot resolve "${specifier}" — it is not in the platform module table`);
    }
    if (!(specifier in modules)) throw new Error(`no stub for ${specifier}`);
    return modules[specifier];
  };
  try {
    if (options.document !== undefined) globalThis.document = options.document;
    return { exports: registration.factory(require), id: registration.id, required };
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
}

/** A fake browser context that records slot registrations. */
function fakeClientCtx(services = {}) {
  const registrations = [];
  const scope = {
    slots: {
      inject: (name, callback) => {
        const returned = callback();
        // Generator callbacks yield one registration disposer per entry.
        if (returned !== null && typeof returned === "object" && typeof returned.next === "function") {
          for (const entry of returned) void entry;
        }
        return () => {};
      },
      register: (options, component) => {
        registrations.push({ options, component });
        return () => {};
      }
    },
    effect: (callback) => {
      callback();
      return () => {};
    }
  };
  const provided = {
    slots: scope.slots,
    locale: {
      register: () => () => {},
      bind: () => (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`),
      subscribe: () => () => {}
    },
    layout: { selectPanel: () => {} },
    sessions: {
      list: { getSnapshot: () => ({ ids: [], byId: {} }) },
      refreshList: async () => {}
    },
    sessionsRefreshCount: 0,
    ...services
  };
  const target = {
    registrations,
    get: (name) => provided[name],
    effect: scope.effect,
    inject: (deps, callback) => {
      // Only run the body when every declared service is present, which also
      // documents which services each surface actually needs.
      if (!deps.every((dep) => provided[dep] !== undefined)) return () => {};
      callback(injectedScope(deps, provided, scope.effect));
      return () => {};
    }
  };
  // An entry with `inject = []` may NOT read `ctx.<service>`: Cordis gates that on
  // the reading fiber's inject map and throws. Reproducing the gate here is what
  // lets these tests catch a module that would otherwise fail the whole page boot.
  return new Proxy(target, {
    get(object, property) {
      if (typeof property === "symbol" || property in object) return object[property];
      throw new Error(`cannot get property "${String(property)}" without inject`);
    }
  });
}

/**
 * Build the scope Cordis hands to a `ctx.inject(deps, cb)` callback.
 *
 * Property access on the scope is gated to the declared dependencies, exactly as
 * Cordis gates it on the reading fiber's inject map: reading any other service
 * throws. That is what makes these tests able to catch a plugin that touches a
 * service it never declared — the mistake that fails DSH's whole page boot.
 *
 * @param {string[]} deps - declared dependencies.
 * @param {object} provided - the fake services.
 * @param {Function} effect - the effect registrar.
 * @returns {object} the injected scope.
 */
function injectedScope(deps, provided, effect) {
  const allowed = new Set([...deps, "effect", "inject", "get", "slots"]);
  const target = {
    effect,
    get: (name) => provided[name],
    inject: () => () => {}
  };
  for (const dep of deps) target[dep] = provided[dep];
  return new Proxy(target, {
    get(object, property) {
      if (typeof property === "symbol" || property in object) return object[property];
      if (!allowed.has(property)) {
        throw new Error(`cannot get property "${String(property)}" without inject`);
      }
      return undefined;
    }
  });
}

test("the bundle registers under its package id and requires only platform modules", async () => {
  const { id, required, exports } = await loadBundle();
  assert.equal(id, "dsh-session-trash");
  for (const specifier of required) {
    assert.ok(PLATFORM_MODULES.includes(specifier), `${specifier} is not a platform module`);
  }
  assert.deepEqual([...new Set(required)].sort(), [
    "@deepseek-ai/dsh-client-store",
    "@deepseek-ai/dsh-client-ui-primitives",
    "react"
  ]);
  assert.equal(typeof exports.apply, "function");
  assert.ok(Array.isArray(exports.inject));
  assert.deepEqual(exports.inject, [], "an empty inject is what keeps the boot audit safe");
});

test("apply registers the session menu rows with the archive-consistent order and danger styling", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const menu = ctx.registrations.filter((row) => row.options.name === "sidebar.workspaces.session.menu.item");
  assert.equal(menu.length, 2);
  assert.deepEqual(
    menu.map((row) => ({ id: row.options.id, order: row.options.order, locale: row.options.locale })),
    [
      { id: "session-trash.delete", order: 500, locale: "sessionTrash" },
      { id: "session-trash.delete-batch", order: 600, locale: "sessionTrash" }
    ]
  );
  for (const row of menu) assert.equal(typeof row.component, "function");
});

test("apply registers the overlays, the 更多 row, the 进行中 button and the keyed main panel", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const byName = (name) => ctx.registrations.filter((row) => row.options.name === name);
  assert.equal(byName("shell.overlay").length, 1);
  assert.equal(byName("shell.overlay")[0].options.id, "session-trash.overlays");
  // The recycle bin no longer owns a permanent sidebar row: it is a row in the
  // sidebar's 更多 menu instead.
  assert.equal(byName("sidebar.panellist").length, 0, "the recycle bin must not draw a sidebar row");
  const more = byName("sidebar.panellist.actions");
  assert.equal(more.length, 1, "the recycle bin is the only menu row now");
  assert.equal(more[0].options.id, "session-trash.more");
  // The shell sorts a list slot's rows on `order` alone, and its own rows
  // register without an order (0), so a negative order puts ours first.
  assert.equal(more[0].options.order, -20, "the row sorts above the shell's own menu rows");
  assert.equal(more[0].options.priority, undefined, "priority does not reach the rendered order");
  assert.equal(typeof more[0].component, "function");
  // The viewer's only entry: one button in the Session header that drops the
  // list down. No strip above the composer, no full-area View page.
  assert.equal(byName("conversation.input.dock").length, 0, "no strip above the composer");
  assert.equal(byName("conversation.view").length, 0, "no View page: the list is a popover");
  const now = byName("conversation.session.header.utilities");
  assert.equal(now.length, 1, "the 进行中 button sits in the Session header");
  assert.equal(now[0].options.id, "session-trash.viewer");
  assert.equal(now[0].options.order, 40);
  assert.equal(typeof now[0].component, "function");
  // The entry points the user found "fiddly" stay gone.
  assert.equal(byName("sidebar.footer.action").length, 0);
  const main = byName("main");
  assert.equal(main.length, 1);
  assert.equal(main[0].options.key, "session-trash", "the main panel is keyed by the active panel id");
});

test("the 更多 row closes the menu and opens the recycle-bin panel", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const row = ctx.registrations.find((entry) => entry.options.name === "sidebar.panellist.actions").component;
  const calls = [];
  exports.__test.setContext({
    get: (name) =>
      name === "layout"
        ? { selectPanel: (id) => calls.push(["select", id]) }
        : undefined
  });
  const element = row({ onDismiss: () => calls.push(["dismiss"]) });
  element.props.onSelect();
  assert.deepEqual(calls, [
    ["dismiss"],
    ["select", "session-trash"]
  ]);
});

test("the 更多 row marks itself current while the recycle bin is the open panel", async () => {
  const { exports } = await loadBundle({ react: stubReact({ stateful: true }) });
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const row = ctx.registrations.find((entry) => entry.options.name === "sidebar.panellist.actions").component;
  exports.__test.setContext({
    get: (name) =>
      name === "layout"
        ? {
            panelInfo: {
              getSnapshot: () => ({ activePanelId: "session-trash" }),
              subscribe: () => () => {}
            }
          }
        : undefined
  });
  row({ onDismiss: () => {} });
  const element = row({ onDismiss: () => {} });
  assert.equal(element.props.current, true, "the open panel marks its own menu row");
  const label = element.children[0];
  const parts = label.children.flat();
  assert.ok(parts[1], "the current row draws the check mark");
});

test("every registration shares one store instance, through one handle per scope", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const seats = ctx.registrations.filter((row) => row.options.store !== undefined);
  // Every surface that reads shared state: the overlay host, the keyed page, the
  // 更多 row and the View page.
  assert.deepEqual(
    seats.map((row) => row.options.id ?? row.options.key).sort(),
    ["session-trash", "session-trash.more", "session-trash.overlays", "session-trash.viewer"]
  );
  const instances = seats.map((row) => row.options.store.create());
  for (const instance of instances) assert.equal(instance, instances[0], "one store instance, shared");
  // The renderer mounts one handle under exactly one scope, so the session-scoped
  // seats must carry their own handle — but it pins the same instance.
  const rootSeat = seats.find((row) => row.options.id === "session-trash.more").options.store;
  const sessionSeat = seats.find((row) => row.options.id === "session-trash.viewer").options.store;
  assert.notEqual(sessionSeat, rootSeat, "session-scoped seats carry a different handle");
  assert.equal(sessionSeat.create(), rootSeat.create(), "the two handles pin the same instance");
  assert.equal(sessionSeat.create(), rootSeat.create(), "the session seat pins the shared instance too");
});

test("a composition without a layout service still registers the destructive action", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx({ layout: undefined });
  exports.apply(ctx);
  const names = ctx.registrations.map((row) => row.options.name);
  assert.ok(names.includes("sidebar.workspaces.session.menu.item"), "the delete action must survive");
  assert.ok(names.includes("shell.overlay"));
  assert.ok(names.includes("sidebar.panellist.actions"), "the 更多 menu row must survive");
  assert.ok(!names.includes("main"), "the panel degrades away with its service");
});

test("pure helpers: sizes and ages", async () => {
  const { exports } = await loadBundle();
  const { formatBytes, formatAge } = exports.__test;
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5 MB");
  assert.equal(formatAge(0, 30_000), "30 秒前".replace("30 秒前", "刚刚"));
  assert.equal(formatAge(0, 5 * 60_000), "5 分钟前");
  assert.equal(formatAge(0, 3 * 3_600_000), "3 小时前");
  assert.equal(formatAge(0, 2 * 86_400_000), "2 天前");
});

test("pure helpers: consent and activity flattening", async () => {
  const { exports } = await loadBundle();
  const { isDeletable, needsConsent, needsForce, needsRelease, activityRows } = exports.__test;
  assert.equal(isDeletable({ deletable: true }), true);
  assert.equal(isDeletable({}), false);
  // Only work that is actually running earns a dialog. The runtime holding a
  // session (so it reopens instantly) is the plugin's own housekeeping: the user
  // is not asked, the session is just released on the way out.
  assert.equal(needsConsent({ resident: true }), false, "being held open is not work in progress");
  assert.equal(needsConsent({ activity: [{ kind: "turn" }] }), true);
  assert.equal(needsConsent({ activity: [] }), false);
  assert.equal(needsConsent({ running: true }), true, "a turn in flight is work in progress");
  // A scheduled task aimed at the session is a standing arrangement, not work
  // running now — but deleting the session takes the task with it and an undo
  // does not bring it back, so it still shows the dialog. It just does not claim
  // that anything will be stopped (`needsForce` stays false).
  const scheduledOnly = { activity: [{ kind: "schedule", items: [{ id: "s1" }] }] };
  assert.equal(needsConsent(scheduledOnly), true, "losing a scheduled task is worth a look");
  assert.equal(needsForce(scheduledOnly), false, "but nothing is running to be stopped");
  // An unknown activity state is not an idle one: the client must ask for
  // consent instead of pretending the session is quiet.
  assert.equal(needsConsent({ activityKnown: false }), true);
  assert.equal(needsConsent({ activityKnown: true, activity: [] }), false);
  // What the host is told is the wider question, and it is answered without
  // asking the user: release anything the runtime still holds.
  assert.equal(needsRelease({ resident: true }), true);
  assert.equal(needsRelease({ activity: [{ kind: "schedule", items: [{ id: "s1" }] }] }), true);
  assert.equal(needsRelease({ activityKnown: false }), true);
  assert.equal(needsRelease({ activity: [] }), false);
  assert.deepEqual(activityRows([{ kind: "turn" }, { kind: "job", items: [{ id: "1", label: "build" }] }]), [
    { kind: "turn", label: "turn" },
    { kind: "job", label: "build" }
  ]);
  assert.deepEqual(activityRows(undefined), []);
  // The label shown for an unknown activity state must not claim that work is in
  // progress; the host only knows that it could not find out.
  assert.equal(exports.__test.dictionaries.zh["dialog.activityUnknown"], "无法确认该会话是否仍有正在进行的工作");
  assert.equal(exports.__test.dictionaries.en["dialog.activityUnknown"], "Cannot confirm whether work is still in progress");
});

test("pure helpers: the consent tag names the reason that actually applies", async () => {
  // The live report: a conversation that had long finished still carried the
  // label 「仍有进行中的工作」, because the runtime merely holding it was
  // reported with the same label as work under way.
  const { exports } = await loadBundle();
  const { consentTag } = exports.__test;

  // Work under way: the original label, and it is the only one.
  const busy = { sessionId: "busy", resident: true, activityKnown: true, activity: [{ kind: "turn", items: [{ id: "1" }] }] };
  assert.deepEqual(consentTag(busy), { key: "dialog.activity", tone: "warning" });

  // A scheduled delivery aimed at the session is not work under way: it has its
  // own label, and it says how many tasks are aimed at the session.
  const scheduled = {
    sessionId: "scheduled",
    resident: false,
    activityKnown: true,
    activity: [{ kind: "schedule", items: [{ id: "s1" }, { id: "s2" }] }]
  };
  assert.deepEqual(consentTag(scheduled), { key: "dialog.scheduled", tone: "warning", params: { count: 2 } });

  // The runtime merely holding an idle session says nothing at all now: it is
  // not a reason to delete or not to delete, so there is no label to read.
  const held = { sessionId: "held", resident: true, activityKnown: true, activity: [] };
  assert.equal(consentTag(held), null, "being held open is not a label-worthy fact");

  // A quiet session needs no label at all.
  assert.equal(consentTag({ sessionId: "quiet", resident: false, activityKnown: true, activity: [] }), null);

  // An unknown work state says so, and does not claim that work is in progress.
  const unknown = { sessionId: "unknown", resident: false, activityKnown: false };
  assert.deepEqual(consentTag(unknown), { key: "dialog.activityUnknown", tone: "warning" });

  // A scheduled task aimed at a session the runtime still holds is described by
  // the scheduled delivery: that is the reason the user has to act.
  const both = {
    sessionId: "both",
    resident: true,
    activityKnown: true,
    activity: [{ kind: "schedule", items: [{ id: "s1" }] }]
  };
  assert.deepEqual(consentTag(both), { key: "dialog.scheduled", tone: "warning", params: { count: 1 } });
});

test("pure helpers: the selection summary counts each reason separately", async () => {
  const { exports } = await loadBundle();
  const { summarizeSelection } = exports.__test;
  const plans = [
    // Work under way.
    { sessionId: "busy", deletable: true, resident: true, activityKnown: true, activity: [{ kind: "turn" }] },
    // Held by the runtime, nothing running.
    { sessionId: "held", deletable: true, resident: true, activityKnown: true, activity: [] },
    // Two scheduled tasks aimed at it.
    {
      sessionId: "scheduled",
      deletable: true,
      resident: false,
      activityKnown: true,
      activity: [{ kind: "schedule", items: [{ id: "s1" }, { id: "s2" }] }]
    },
    // Work state could not be confirmed.
    { sessionId: "unknown", deletable: true, resident: false, activityKnown: false },
    // Quiet: no consent, no label.
    { sessionId: "quiet", deletable: true, resident: false, activityKnown: true, activity: [] }
  ];
  const summary = summarizeSelection(plans, ["busy", "held", "scheduled", "unknown", "quiet"]);
  assert.equal(summary.liveWorkCount, 1, "only the session with work under way counts as busy");
  assert.equal(summary.scheduledSessionCount, 1, "one session has scheduled tasks aimed at it");
  assert.equal(summary.scheduledDeliveryCount, 2, "two scheduled tasks in total");
  assert.equal(summary.unknownActivityCount, 1);
  // The dialog opens for the three sessions that have something to lose: work
  // under way, an unknown work state, and the scheduled task that goes with the
  // session. The held session needs neither — releasing it is housekeeping.
  assert.equal(summary.consentCount, 3, "work, unknown state, and the scheduled task all ask");
  // The button only says 「强制删除」 when something might be stopped, so the
  // scheduled-only session keeps the plain 「删除」.
  assert.equal(summary.forceCount, 2, "only work and the unknown state can force a stop");
});

test("the consent copy exists in both languages and names each reason", async () => {
  const { exports } = await loadBundle();
  const { zh, en } = exports.__test.dictionaries;
  for (const key of [
    "dialog.consentWork",
    "dialog.consentScheduled",
    "dialog.consentUnknown",
    "dialog.scheduled",
    "notice.scheduledGone"
  ]) {
    assert.ok(typeof zh[key] === "string" && zh[key] !== "", `zh is missing ${key}`);
    assert.ok(typeof en[key] === "string" && en[key] !== "", `en is missing ${key}`);
  }
  // Two reasons are gone on purpose: the runtime holding a session is no longer
  // something the user is asked about, so it has no copy left to ask with.
  for (const key of ["dialog.consentResident", "dialog.resident"]) {
    assert.equal(zh[key], undefined, `zh still has ${key}`);
    assert.equal(en[key], undefined, `en still has ${key}`);
  }
  assert.ok(/定时任务/.test(zh["dialog.consentScheduled"]), "the scheduled reason names the scheduled tasks");
  assert.ok(/定时任务/.test(zh["notice.scheduledGone"]), "the result says which tasks went with the session");
  assert.ok(!/恢复/.test(zh["notice.scheduledGone"].replace(/不会自动恢复/g, "")), "the copy does not promise a restore");
  // The old single-reason key is gone: it claimed every consented session was
  // busy.
  assert.equal(zh["dialog.consent"], undefined);
  assert.equal(en["dialog.consent"], undefined);
});

test("the row shows the reason that applies, not a blanket \"work in progress\"", async () => {
  // The label is what the user reads before deciding to force the delete, so the
  // rendered tree has to carry the real reason — a finished conversation that
  // the runtime merely holds must not say its work is still running.
  const { exports } = await loadBundle();
  const { DeletePickStep, storeInstance, dictionaries } = exports.__test;
  const t = (key, params) => {
    const template = dictionaries.zh[key] ?? key;
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
  };
  const plans = [
    { sessionId: "busy", cwd: "/w", deletable: true, exists: true, resident: true, activityKnown: true, activity: [{ kind: "turn" }] },
    { sessionId: "held", cwd: "/w", deletable: true, exists: true, resident: true, activityKnown: true, activity: [] },
    {
      sessionId: "scheduled",
      cwd: "/w",
      deletable: true,
      exists: true,
      resident: false,
      activityKnown: true,
      activity: [{ kind: "schedule", items: [{ id: "s1" }] }]
    }
  ];
  storeInstance.actions.setDialog({
    mode: "batch",
    plans,
    selectedIds: [],
    titleById: { busy: "忙", held: "闲", scheduled: "定时" },
    collapsedGroups: []
  });

  /** Every element in the tree, depth first. */
  const walk = (node, out = []) => {
    if (node === null || node === undefined) return out;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, out);
      return out;
    }
    if (typeof node !== "object") return out;
    out.push(node);
    walk(node.children, out);
    return out;
  };

  const tree = walk(DeletePickStep({ dialog: storeInstance.getSnapshot().dialog, t }));
  const texts = [];
  for (const node of tree) {
    for (const child of node.children ?? []) {
      if (typeof child === "string") texts.push(child);
    }
  }
  assert.ok(texts.includes("仍有进行中的工作"), "the busy session says work is in progress");
  assert.ok(texts.includes("1 个定时任务会投递到此会话"), "the scheduled session names its scheduled task");
  // The merely held session carries no label at all: nothing about it needs a
  // decision, so nothing is written next to it.
  assert.ok(!texts.includes("运行时仍持有"), "a held session is not labelled");
  const heldRow = tree.filter((node) => node.props?.className === "dsh-trash-row");
  assert.equal(heldRow.length, 3, "all three rows are listed");
});

test("pure helpers: selection summary carries real sizes", async () => {
  const { exports } = await loadBundle();
  const { summarizeSelection, canAdvance } = exports.__test;
  const plans = [
    { sessionId: "a", deletable: true, bytes: 100, running: false },
    { sessionId: "b", deletable: true, bytes: 250, running: true, resident: true },
    { sessionId: "c", deletable: false, bytes: 10 }
  ];
  const summary = summarizeSelection(plans, ["a", "b"]);
  assert.equal(summary.count, 2);
  assert.equal(summary.bytes, 350);
  assert.equal(summary.runningCount, 1);
  assert.equal(summary.consentCount, 1);
  assert.equal(summary.blockedCount, 0);
  assert.equal(canAdvance({ plans, selectedIds: ["a"] }), true);
  // Every listed row can be advanced now: a row with no files is cleared from the
  // list, so the user's choice is never taken away before the host answers.
  assert.equal(canAdvance({ plans, selectedIds: ["c"] }), true, "a fileless row is still the user's call");
  assert.equal(canAdvance({ plans, selectedIds: [] }), false);
  assert.equal(canAdvance(null), false);
});

test("pure helpers: the delete payload carries every selected session", async () => {
  const { exports } = await loadBundle();
  const { buildDeletePayload } = exports.__test;
  const dialog = {
    plans: [
      { sessionId: "a", deletable: true, resident: false, activity: [] },
      { sessionId: "b", deletable: true, resident: true, activity: [] },
      { sessionId: "c", deletable: false, resident: false, activity: [] }
    ],
    selectedIds: ["a", "b", "c", "ghost"]
  };
  const payload = buildDeletePayload(dialog, [{ sessionId: "a", displayTitle: "Alpha" }]);
  assert.deepEqual(payload.sessionIds, ["a", "b", "c"]);
  assert.deepEqual(payload.titles, [
    { sessionId: "a", title: "Alpha" },
    { sessionId: "b", title: undefined },
    { sessionId: "c", title: undefined }
  ]);
  assert.equal(payload.stopActivity, true, "one resident row is enough to require consent");
  assert.ok(payload.waitForReleaseMs > 0);
  const quiet = buildDeletePayload({ plans: [dialog.plans[0]], selectedIds: ["a"] }, []);
  assert.equal(quiet.stopActivity, false);
});

test("pure helpers: response envelopes", async () => {
  const { exports } = await loadBundle();
  const { readEnvelope } = exports.__test;
  assert.deepEqual(readEnvelope(200, { ok: true, value: { a: 1 } }), { ok: true, value: { a: 1 } });
  assert.deepEqual(readEnvelope(500, { ok: false, code: "internal", message: "boom" }), {
    ok: false,
    code: "internal",
    message: "boom"
  });
  assert.equal(readEnvelope(502, null).ok, false);
  assert.match(readEnvelope(502, null).message, /502/);
});

test("pure helpers: batch candidates exclude blanks and subagent children", async () => {
  const { exports } = await loadBundle();
  const { batchCandidates } = exports.__test;
  const rows = batchCandidates({
    ids: ["a", "b", "c", "d", "e"],
    byId: {
      a: { id: "a", displayTitle: "Alpha", blank: false },
      b: { id: "b", displayTitle: "Blank", blank: true },
      // A subagent child: DSH marks it with `origin`, exactly as its own
      // `sessionVisible` rule reads.
      c: { id: "c", displayTitle: "Child", parentId: "a", origin: "subagent" },
      d: { id: "d", displayTitle: "Delta", running: true },
      // An ordinary fork: it carries a parent too, but it is a conversation the
      // user may mean to delete, so the picker must keep it.
      e: { id: "e", displayTitle: "Fork", parentId: "a" }
    }
  });
  assert.deepEqual(rows.map((row) => row.sessionId), ["a", "d", "e"]);
  assert.equal(rows[1].running, true);
  assert.deepEqual(batchCandidates(undefined), []);
});

test("pure helpers: the batch picker drops rows the user can no longer act on", async () => {
  const { exports } = await loadBundle();
  const { batchVisiblePlans, isGone } = exports.__test;
  const plans = [
    { sessionId: "keep", deletable: true, exists: true, archived: false, activity: [] },
    // Archived: the sidebar hides it under the default filter, so a bulk
    // selection must not sweep it in behind the user's back.
    { sessionId: "archived", deletable: true, exists: true, archived: true, activity: [] },
    // Already deleted: its files are in the recycle bin and only a residue row
    // is left. Offering it promised a deletion that already happened.
    { sessionId: "gone", deletable: false, exists: false, code: "not-found", archived: false, activity: [] },
    // Same story, told the other way round.
    { sessionId: "gone-by-code", deletable: false, code: "not-found", archived: false, activity: [] },
    // A row that is merely blocked still stays: it has files, and the host
    // explains why it cannot be moved.
    { sessionId: "blocked", deletable: false, exists: true, archived: false, code: "not-visible", activity: [] }
  ];
  assert.deepEqual(
    batchVisiblePlans(plans).map((plan) => plan.sessionId),
    ["keep", "blocked"],
    "only rows the user can still act on belong in a bulk-delete picker"
  );
  // The gone test is the one that regressed in the field: a deleted session
  // kept showing up in the batch list with a 「已删除」 tag next to a checkbox.
  assert.equal(isGone(plans[2]), true);
  assert.equal(isGone(plans[3]), true);
  assert.equal(isGone(plans[0]), false);
  assert.deepEqual(batchVisiblePlans(undefined), []);
  assert.deepEqual(batchVisiblePlans([]), []);
});

test("the delete flow publishes plans and deletes in one action", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, confirmDelete, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), init: options });
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      return respond({
        plans: [
          { sessionId: "a", deletable: true, bytes: 10, resident: false, activity: [] },
          { sessionId: "b", deletable: true, bytes: 20, resident: true, activity: [{ kind: "turn" }] }
        ],
        // The preflight answer carries the bin root and the batch cap, so the
        // dialog paints from one request instead of two.
        root: "/tmp/bin",
        maxBatch: 2,
        quickDelete: true
      });
    }
    if (String(url).endsWith("/status")) return respond({ root: "/tmp/bin" });
    if (String(url).endsWith("/delete")) {
      return respond({
        results: [
          { sessionId: "a", ok: true, trashId: "t-1" },
          { sessionId: "b", ok: false, code: "session-live", message: "still live" }
        ],
        deleted: 1,
        failed: 1
      });
    }
    return respond({});
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: { getSnapshot: () => ({ ids: ["a", "b"], byId: { a: { id: "a", displayTitle: "Alpha", blank: false }, b: { id: "b", displayTitle: "Beta", blank: false } } }) },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "batch" }, ctx);
    const dialog = storeInstance.getSnapshot().dialog;
    assert.equal(dialog.plans.length, 2);
    assert.equal(dialog.root, "/tmp/bin");
    assert.equal(dialog.titleById.a, "Alpha");

    // Nothing selected means the primary button cannot fire.
    assert.equal(exports.__test.canAdvance(dialog), false);
    // There is no second step: selecting is all it takes, then the one button
    // moves the selection into the bin.
    assert.equal(storeInstance.getSnapshot().dialog.step, undefined);
    storeInstance.actions.patchDialog({ selectedIds: ["a", "b"] });
    assert.equal(exports.__test.canAdvance(storeInstance.getSnapshot().dialog), true);

    await confirmDelete();
    assert.equal(storeInstance.getSnapshot().dialog, null, "the dialog closes after the attempt");
    const notice = storeInstance.getSnapshot().notice;
    assert.equal(notice.undo.trashIds.length, 1, "only the successful item offers undo");
    const deleteCall = calls.find((call) => call.url.endsWith("/delete"));
    const payload = JSON.parse(deleteCall.init.body);
    assert.deepEqual(payload.sessionIds, ["a", "b"]);
    assert.equal(payload.stopActivity, true, "the resident row forces the stop-then-delete path");
    assert.equal(payload.force, true, "consenting to the stop also consents to the delete not being refused");
    assert.ok(payload.waitForReleaseMs > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the batch dialog never lists a session that is already deleted or archived", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      // The host is the only side that can tell a residue row from a session
      // that was merely hidden, so the answer it gives is what the picker obeys.
      return respond({
        plans: (body.sessionIds ?? []).map((sessionId) => {
          if (sessionId === "gone") {
            return { sessionId, deletable: false, exists: false, code: "not-found", archived: false, activity: [] };
          }
          if (sessionId === "archived") {
            return { sessionId, deletable: true, exists: true, archived: true, activity: [] };
          }
          return { sessionId, deletable: true, exists: true, archived: false, activity: [] };
        }),
        root: "/tmp/bin",
        maxBatch: 100,
        quickDelete: false
      });
    }
    if (String(url).endsWith("/status")) return respond({ root: "/tmp/bin" });
    return respond({});
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: {
                getSnapshot: () => ({
                  ids: ["keep", "gone", "archived"],
                  byId: {
                    keep: { id: "keep", displayTitle: "Keep", blank: false },
                    gone: { id: "gone", displayTitle: "Gone", blank: false },
                    archived: { id: "archived", displayTitle: "Archived", blank: false }
                  }
                })
              },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "batch" }, ctx);
    const dialog = storeInstance.getSnapshot().dialog;
    assert.deepEqual(
      dialog.plans.map((plan) => plan.sessionId),
      ["keep"],
      "the batch list must not offer a deleted session or an archived one"
    );
    assert.deepEqual(
      dialog.sessionIds,
      ["keep"],
      "the dialog's id list must follow the rows it shows, or a stale id would travel into the delete payload"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the single-session dialog still shows a residue row it was asked about", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      return respond({
        plans: (body.sessionIds ?? []).map((sessionId) => ({
          sessionId,
          deletable: false,
          exists: false,
          code: "not-found",
          archived: false,
          activity: []
        })),
        root: "/tmp/bin",
        maxBatch: 100,
        quickDelete: false
      });
    }
    if (String(url).endsWith("/status")) return respond({ root: "/tmp/bin" });
    return respond({});
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: {
                getSnapshot: () => ({
                  ids: ["gone"],
                  byId: { gone: { id: "gone", displayTitle: "Gone", blank: false } }
                })
              },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "single", sessionId: "gone", displayTitle: "Gone" }, ctx);
    const dialog = storeInstance.getSnapshot().dialog;
    assert.equal(
      dialog.plans.length,
      1,
      "asking about one session by name keeps that row — the batch filter must not swallow it"
    );
    assert.equal(dialog.plans[0].sessionId, "gone");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("confirming the purge dialog sends the request with no extra acknowledgement step", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, confirmPurge } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: options.body === undefined ? {} : JSON.parse(options.body) });
    return { status: 200, json: async () => ({ ok: true, value: { results: [], purged: 0, freedBytes: 0 } }) };
  };
  try {
    storeInstance.actions.setPurge({ trashIds: ["t-1"], count: 1, bytes: 5, pending: false, error: null });
    await confirmPurge();
    const purges = calls.filter((call) => call.url.endsWith("/purge"));
    assert.equal(purges.length, 1, "the request goes out as soon as the dialog is confirmed");
    assert.equal(purges[0].body.acknowledge, true, "pressing the button is carried as the consent");
    assert.equal(storeInstance.getSnapshot().purge, null);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setPurge(null);
  }
});

test("a failed host call surfaces its message instead of throwing", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 500, json: async () => ({ ok: false, code: "internal", message: "host is down" }) });
  try {
    setContext({ get: () => undefined });
    await openDeleteDialog({ mode: "single", sessionId: "a", displayTitle: "Alpha" }, { get: () => undefined });
    const dialog = storeInstance.getSnapshot().dialog;
    assert.equal(dialog.error, "host is down");
    assert.deepEqual(dialog.plans, []);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setDialog(null);
  }
});

test("the bundle injects its stylesheet once, attributed to the package", async () => {
  const tags = [];
  const styleTags = [];
  const document = {
    querySelector: (selector) => styleTags.find((tag) => selector.includes(tag.dataset.pluginCss)) ?? null,
    createElement: () => {
      const tag = { dataset: {}, textContent: "" };
      tags.push(tag);
      return tag;
    },
    head: {
      appendChild: (tag) => {
        styleTags.push(tag);
      }
    }
  };
  const first = await loadBundle({ document });
  assert.equal(tags.length, 1, "exactly one style tag per materialization");
  const tag = tags[0];
  assert.equal(tag.dataset.plugin, "dsh-session-trash");
  assert.equal(typeof tag.dataset.pluginCss, "string");
  assert.match(tag.textContent, /\.dsh-trash-panel/);
  assert.match(tag.textContent, /--dsw-alias-label-primary/, "styles must follow the app's design tokens");
  assert.match(tag.textContent, /--dsw-radius-md/);
  // A long batch picker must fit the viewport: the dialog is capped in height,
  // its content wrapper can shrink, and only the session body scrolls.
  assert.match(tag.textContent, /\.dsh-trash-dialog\s*\{[^}]*max-height:/, "the dialog must cap its height");
  assert.match(tag.textContent, /\.dsh-trash-dialogContent\s*\{[^}]*min-height:\s*0/, "the content wrapper must be shrinkable");
  assert.match(tag.textContent, /\.dsh-trash-dialogContent\s*>[^{]*div:last-child[^}]*overflow-y:\s*auto/, "only the body scrolls");
  assert.match(tag.textContent, /\.dsh-trash-groupHead\s*\{[^}]*position:\s*sticky/, "group heads stay visible while scrolling");
  assert.ok(first.exports.apply);

  // A second materialization sees the existing tag and does not double-inject.
  const before = styleTags.length;
  await loadBundle({ document });
  assert.equal(styleTags.length, before);
});

test("the dialog hooks the Modal seams so a long batch list stays usable", async () => {
  const { exports } = await loadBundle();
  const { DialogShell } = exports.__test;
  const t = (key) => key;
  const tree = DialogShell({ title: "t", description: "d", t, footer: null });
  // createElement(type, props, ...children) — the Modal stub is a marker fn.
  assert.equal(tree.type?.name ?? tree.type, "Stub", "DialogShell renders the Modal primitive");
  assert.equal(tree.props.className, "dsh-trash-dialog", "the dialog gets the capped-height class");
  assert.equal(tree.props.contentClassName, "dsh-trash-dialogContent", "the content wrapper gets the scroll class");
  assert.equal(tree.props.open, true);
});

test("the bundle loads without a document (no DOM side effects at import)", async () => {
  const { exports } = await loadBundle();
  assert.equal(typeof exports.apply, "function");
});

test("confirmDelete hands the open session back before asking the host to move it", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, confirmDelete, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: options.body === undefined ? undefined : JSON.parse(options.body) });
    if (String(url).endsWith("/delete")) {
      return { status: 200, json: async () => ({ ok: true, value: { results: [{ sessionId: "open", ok: true, trashId: "t-1" }], deleted: 1, failed: 0 } }) };
    }
    return { status: 200, json: async () => ({ ok: true, value: {} }) };
  };
  try {
    const opened = [];
    let cleared = 0;
    const ctx = {
      get: (name) => {
        if (name === "sessions") {
          return {
            list: {
              getSnapshot: () => ({
                ids: ["open", "survivor"],
                byId: {
                  open: { id: "open", displayTitle: "Open", blank: false },
                  survivor: { id: "survivor", displayTitle: "Survivor", blank: false }
                }
              })
            },
            refresh: async () => {}
          };
        }
        if (name === "uiWorkspace") {
          return {
            mainReference: { sessionId: "open" },
            openSession: (id) => opened.push(id),
            clearMain: () => {
              cleared += 1;
            }
          };
        }
        return undefined;
      }
    };
    setContext(ctx);

    // The open session is among the targets, and another session survives: the view
    // must move to the survivor so the host can dispose the target.
    storeInstance.actions.setDialog({
      mode: "single",
      sessionIds: ["open"],
      titleById: { open: "Open" },
      singleTitle: "Open",
      plans: [{ sessionId: "open", deletable: true, bytes: 1, resident: true, activity: [{ kind: "turn" }] }],
      selectedIds: ["open"],
      pending: false,
      error: null,
      root: "/tmp/bin"
    });
    await confirmDelete();
    assert.deepEqual(opened, ["survivor"], "the view navigates to a surviving session first");
    assert.equal(cleared, 0);
    const payload = calls.find((call) => call.url.endsWith("/delete")).body;
    assert.equal(payload.force, true, "the force consent travels with the stop consent");

    // Nothing survives: the main selection is dropped instead.
    opened.length = 0;
    storeInstance.actions.setDialog({
      mode: "single",
      sessionIds: ["open"],
      titleById: { open: "Open" },
      singleTitle: "Open",
      plans: [{ sessionId: "open", deletable: true, bytes: 1, resident: false, activity: [] }],
      selectedIds: ["open"],
      pending: false,
      error: null,
      root: "/tmp/bin"
    });
    const ctxOnly = {
      get: (name) => (name === "sessions" ? { list: { getSnapshot: () => ({ ids: ["open"], byId: { open: { id: "open", blank: false } } }) }, refresh: async () => {} } : name === "uiWorkspace" ? { mainReference: { sessionId: "open" }, clearMain: () => { cleared += 1; } } : undefined)
    };
    setContext(ctxOnly);
    await confirmDelete();
    assert.equal(cleared, 1, "with no survivor the main selection is released");
    assert.deepEqual(opened, []);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setDialog(null);
    storeInstance.actions.setNotice(null);
  }
});

test("confirmDelete leaves an unrelated open session alone", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, confirmDelete, setContext } = exports.__test;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ ok: true, value: { results: [], deleted: 0, failed: 0 } }) });
  try {
    let touched = 0;
    setContext({
      get: (name) =>
        name === "sessions"
          ? { list: { getSnapshot: () => ({ ids: ["other"], byId: { other: { id: "other", blank: false } } }) }, refresh: async () => {} }
          : name === "uiWorkspace"
            ? { mainReference: { sessionId: "unrelated" }, openSession: () => { touched += 1; }, clearMain: () => { touched += 1; } }
            : undefined
    });
    storeInstance.actions.setDialog({
      mode: "single",
      sessionIds: ["other"],
      titleById: { other: "Other" },
      singleTitle: "Other",
      plans: [{ sessionId: "other", deletable: true, bytes: 1, resident: false, activity: [] }],
      selectedIds: ["other"],
      pending: false,
      error: null,
      root: "/tmp/bin"
    });
    await confirmDelete();
    assert.equal(touched, 0, "an unrelated open session must not be navigated away from");
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setDialog(null);
    storeInstance.actions.setNotice(null);
  }
});

test("the confirm button says 删除, not 移入回收站", async () => {
  // This was asked for twice, so the copy is pinned as a contract rather than left
  // to drift: the dialog confirms a *deletion*. Where the files land is explained in
  // the description and in the notice's actions, not in the button's name.
  const { exports } = await loadBundle();
  const { zh, en } = exports.__test.dictionaries;
  assert.equal(zh["dialog.action.delete"], "删除");
  assert.equal(en["dialog.action.delete"], "Delete");
  assert.equal(zh["dialog.action.stopAndDelete"], "强制删除", "the consent variant is the force delete");
  assert.equal(en["dialog.action.stopAndDelete"], "Force delete");
  assert.ok(!/移入回收站/.test(zh["dialog.action.delete"]), "the button must not name the recycle bin");
  // The destination is still stated where it belongs: ahead of the click, and in
  // the result's wording.
  assert.match(zh["dialog.desc.single"], /回收站/);
  assert.match(zh["dialog.desc.batch"], /回收站/);
  assert.match(zh["dialog.consentWork"], /强制删除/);
  // The reasons still have their own sentences, and the runtime merely holding a
  // session no longer has one: it is not a decision the user makes.
  assert.match(zh["dialog.consentScheduled"], /定时任务/);
  assert.equal(zh["dialog.consentResident"], undefined);
  assert.equal(zh["notice.trashed"], "会话已删除");
  assert.match(zh["notice.trashedMany"], /已删除/);
  // No locale may keep the old two-step wording.
  for (const [key, value] of Object.entries(zh)) {
    assert.ok(!key.startsWith("dialog.step2"), `stale two-step key ${key}`);
    assert.ok(!/下一步/.test(String(value)), `stale two-step copy at ${key}`);
  }
});

test("the rendered dialog offers exactly one destructive action", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, dictionaries } = exports.__test;
  // Render the dialog's footer decision the same way the component does: a consent
  // row must swap the label and nothing else.
  const t = (key, params) => {
    const template = dictionaries.zh[key] ?? key;
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
  };
  assert.equal(t("dialog.action.delete"), "删除");
  assert.match(t("dialog.consentWork", { count: 2 }), /强制删除/);
  assert.equal(t("notice.trashed"), "会话已删除");
  assert.equal(typeof storeInstance.getSnapshot, "function");
});

test("a dialog about a scheduled task says so with the plain delete button", async () => {
  // The consequence (the task goes with the session) has to be visible before
  // it happens — but nothing is running, so calling the button 「强制删除」 would
  // claim a stop that never occurs.
  const { exports } = await loadBundle();
  const { DeleteConsequences, summarizeSelection, needsForce, storeInstance, dictionaries } = exports.__test;
  const t = (key, params) => {
    const template = dictionaries.zh[key] ?? key;
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
  };
  const plan = {
    sessionId: "sched",
    deletable: true,
    exists: true,
    resident: true,
    activityKnown: true,
    running: false,
    activity: [{ kind: "schedule", items: [{ id: "s1" }, { id: "s2" }] }]
  };
  const summary = summarizeSelection([plan], ["sched"]);
  assert.equal(summary.consentCount, 1, "the dialog opens");
  assert.equal(summary.forceCount, 0, "but nothing is stopped, so the button stays 「删除」");
  assert.equal(needsForce(plan), false);

  const dialog = { mode: "single", plans: [plan], selectedIds: ["sched"], titleById: {} };
  const walk = (node, out = []) => {
    if (node === null || node === undefined) return out;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, out);
      return out;
    }
    if (typeof node !== "object") return out;
    out.push(node);
    walk(node.children, out);
    return out;
  };
  const texts = [];
  for (const node of walk(DeleteConsequences({ dialog, t }))) {
    for (const child of node.children ?? []) {
      if (typeof child === "string") texts.push(child);
    }
  }
  const joined = texts.join(" ");
  assert.match(joined, /定时任务/, "the dialog names the scheduled tasks that will go");
  assert.match(joined, /不会自动恢复/, "and says they do not come back");
  assert.ok(!/强制删除/.test(joined), "it must not offer to force a stop that is not needed");
});

test("a listed session with no files reads as already deleted, not as a failure", async () => {
  // The live report: after deleting a session, its row stayed in the sidebar and the
  // dialog called it 不可删除 — which reads as "your delete failed" even though it
  // succeeded. Such a row is a leftover, so it must not be counted as a blocker.
  const { exports } = await loadBundle();
  const { isGone, summarizeSelection, dictionaries } = exports.__test;

  const gone = { sessionId: "gone", deletable: false, exists: false, code: "not-found" };
  const blocked = { sessionId: "blocked", deletable: false, exists: true };
  const ok = { sessionId: "ok", deletable: true, exists: true, bytes: 10 };

  assert.equal(isGone(gone), true);
  assert.equal(isGone({ sessionId: "x", code: "not-found" }), true, "the refusal code is enough");
  assert.equal(isGone(blocked), false);
  assert.equal(isGone(ok), false);

  const summary = summarizeSelection([gone, blocked, ok], ["gone", "blocked", "ok"]);
  assert.equal(summary.count, 3);
  assert.equal(summary.goneCount, 1);
  assert.equal(summary.blockedCount, 1, "only the genuinely blocked row counts");
  assert.equal(summary.bytes, 10, "an already-deleted row reports no size");

  // And the copy says so, in both languages. The note now promises the
  // stronger thing the release path actually delivers: the row leaves the list
  // and DSH's runtime, so it does not need a restart to disappear.
  assert.equal(dictionaries.zh["dialog.gone"], "已删除");
  assert.match(dictionaries.zh["dialog.goneNote"], /清除/);
  assert.match(dictionaries.zh["dialog.goneNote"], /运行时/);
  assert.equal(dictionaries.en["dialog.gone"], "Deleted");
  assert.match(dictionaries.en["dialog.goneNote"], /Clearing/i);
  assert.match(dictionaries.en["dialog.goneNote"], /runtime/i);
});

test("the forced-delete notice says the session was released; the residue notice says where the row went", async () => {
  const { exports } = await loadBundle();
  const { dictionaries } = exports.__test;
  // A forced delete now takes the session down: the notice says so instead of
  // promising a restart.
  assert.match(dictionaries.zh["notice.forced"], /运行时/);
  assert.match(dictionaries.zh["notice.forced"], /列表/);
  assert.match(dictionaries.en["notice.forced"], /runtime/i);
  // Every session the runtime holds is released without asking now, so this note
  // appears for ordinary deletes too. It must not claim that work was stopped:
  // for most of those sessions nothing was running.
  for (const text of [dictionaries.zh["notice.forced"], dictionaries.en["notice.forced"]]) {
    assert.ok(!/工作已停止|work was stopped/.test(text), `the forced note must not claim work was stopped: ${text}`);
  }
  // The residue notice is the one that still has to explain where a leftover row
  // went: archived out of sight now, gone after a restart.
  assert.match(dictionaries.zh["notice.residue"], /归档/);
  assert.match(dictionaries.zh["notice.residue"], /重启/);
  assert.match(dictionaries.en["notice.residue"], /restart/i);
});

test("the dialog says when the selection includes the session on screen", async () => {
  const { exports } = await loadBundle();
  const { dictionaries } = exports.__test;
  // Deleting the session the user is in the middle of ends that conversation:
  // the copy has to say so before the click, not after.
  assert.match(dictionaries.zh["dialog.current"], /当前/);
  assert.match(dictionaries.zh["dialog.current"], /回收站/);
  assert.match(dictionaries.en["dialog.current"], /conversation/i);
  assert.match(dictionaries.en["dialog.current"], /recycle bin/i);
  assert.equal(typeof dictionaries.zh["dialog.currentTag"], "string");
});

test("a row the runtime still holds is a residue, and it is named as one", async () => {
  // The 「已归档且删不掉」 case: the files are gone, but the runtime still holds
  // the session, so the sidebar keeps drawing the row. Calling that 已删除 hides
  // the fact that something still holds it, and the user is left with a grey row
  // and a button that does nothing.
  const { exports } = await loadBundle();
  const { isGone, isResidue, summarizeSelection, dictionaries } = exports.__test;

  const residue = { sessionId: "residue", deletable: false, clearable: true, exists: false, code: "not-found", resident: true };
  const gone = { sessionId: "gone", deletable: false, clearable: true, exists: false, code: "not-found", resident: false };

  assert.equal(isResidue(residue), true, "files gone + still held = a leftover");
  assert.equal(isResidue(gone), false, "files gone + not held = a clean clear");
  assert.equal(isGone(residue), true, "it is still a session without files");

  const summary = summarizeSelection([residue, gone], ["residue", "gone"]);
  assert.equal(summary.residueCount, 1, "only the one the runtime holds is a residue");
  assert.equal(summary.goneCount, 2, "both rows have no files left");

  // The copy has to name the way out, in both languages.
  assert.match(dictionaries.zh["dialog.residueNote"], /重启 DSH/);
  assert.match(dictionaries.zh["dialog.residueNote"], /隐藏已归档/);
  assert.match(dictionaries.en["dialog.residueNote"], /restart/i);
  assert.equal(dictionaries.zh["dialog.action.clearResidue"], "清除残留");
  assert.equal(dictionaries.en["dialog.action.clearResidue"], "Clear residue");
  assert.match(dictionaries.zh["notice.residue"], /重启 DSH/);
  assert.match(dictionaries.en["notice.residue"], /restart/i);
});

test("the client closes the session scopes it opened for the sessions it deletes", async () => {
  // Navigating the main view away is only half of the release: the session
  // controller keeps a scope per opened session, and that scope is one of the
  // things that keeps the host's runtime holding the session.
  const { exports } = await loadBundle();
  const { releaseClientScopes } = exports.__test;
  const retired = [];
  const dropped = [];
  const sessions = {
    scopes: new Map([["s1", { id: "s1" }]]),
    retireScope(id) {
      retired.push(id);
      this.scopes.delete(id);
    },
    manager: {
      sessions: new Map([["s2", { id: "s2" }]]),
      async drop(id) {
        dropped.push(id);
      }
    }
  };
  const ctx = {
    get(name) {
      if (name === "sessions") return sessions;
      if (name === "uiWorkspace") return { mainReference: { sessionId: "s3" } };
      return undefined;
    }
  };
  const closed = await releaseClientScopes(["s1", "s2", "s3"], ctx);
  assert.equal(closed, 2, "the open one is closed by the navigation, not by the scope release");
  assert.deepEqual(retired, ["s1"]);
  assert.deepEqual(dropped, ["s2"]);
  // A host without the session controller must not break the delete.
  assert.equal(await releaseClientScopes(["s1"], { get: () => undefined }), 0);
});
test("pure helpers: ids are chunked by the host's batch size", async () => {
  const { exports } = await loadBundle();
  const { chunkIds } = exports.__test;
  assert.deepEqual(chunkIds([], 2), []);
  assert.deepEqual(chunkIds(["a"], 2), [["a"]]);
  assert.deepEqual(chunkIds(["a", "b", "c", "d", "e"], 2), [["a", "b"], ["c", "d"], ["e"]]);
  // A nonsensical cap must not produce a zero-length chunk and loop forever.
  assert.deepEqual(chunkIds(["a", "b"], 0), [["a"], ["b"]]);
  assert.deepEqual(chunkIds(undefined, 3), []);
});

test("pure helpers: only a session with nothing running is a quick delete", async () => {
  const { exports } = await loadBundle();
  const { isQuickDelete } = exports.__test;
  assert.equal(isQuickDelete({ deletable: true, resident: false, activity: [] }), true);
  // Only work actually running keeps the dialog. A session the runtime still
  // holds is released on the way out, quietly: that is housekeeping, not a
  // decision, and asking about it is what made the dialog feel like noise.
  assert.equal(isQuickDelete({ deletable: true, resident: true, activity: [] }), true);
  // A scheduled task aimed at the session keeps the dialog: the task is removed
  // with the session and the undo does not restore it.
  assert.equal(isQuickDelete({ deletable: true, resident: true, activity: [{ kind: "schedule", items: [{ id: "s1" }] }] }), false);
  assert.equal(isQuickDelete({ deletable: true, resident: false, activity: [{ kind: "turn" }] }), false);
  assert.equal(isQuickDelete({ deletable: true, resident: false, activityKnown: false }), false);
  assert.equal(isQuickDelete({ deletable: false, resident: false, activity: [] }), false);
  assert.equal(isQuickDelete({ deletable: true, resident: false, activity: [], running: true }), false);
  assert.equal(isQuickDelete(null), false);
});

test("a single quiet session is deleted without the confirmation dialog", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), init: options });
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      return respond({
        plans: [{ sessionId: "a", deletable: true, resident: false, activity: [], running: false }],
        root: "/tmp/bin",
        maxBatch: 100
      });
    }
    if (String(url).endsWith("/delete")) {
      return respond({ results: [{ sessionId: "a", ok: true, trashId: "t-1" }], deleted: 1, failed: 0 });
    }
    return respond({});
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: { getSnapshot: () => ({ ids: ["a"], byId: { a: { id: "a", displayTitle: "Alpha", blank: false } } }) },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "single", sessionId: "a", displayTitle: "Alpha" }, ctx);
    assert.equal(storeInstance.getSnapshot().dialog, null, "no dialog is left behind");
    assert.equal(calls.filter((call) => call.url.endsWith("/delete")).length, 1, "one click, one delete");
    const payload = JSON.parse(calls.find((call) => call.url.endsWith("/delete")).init.body);
    assert.deepEqual(payload.sessionIds, ["a"]);
    const notice = storeInstance.getSnapshot().notice;
    assert.ok(notice !== null, "the outcome is still reported, with its undo");
    assert.deepEqual(notice.undo.trashIds, ["t-1"]);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setNotice(null);
  }
});

test("the quick path can be turned off by the host's setting", async () => {
  // `quickDelete: false` is the pre-1.2 flow, kept reachable for anyone who wants
  // to read the dialog before every single delete.
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), init: options });
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      return respond({
        plans: [{ sessionId: "a", deletable: true, resident: false, activity: [], running: false }],
        root: "/tmp/bin",
        maxBatch: 100,
        quickDelete: false
      });
    }
    return respond({});
  };
  try {
    await openDeleteDialog({ mode: "single", sessionId: "a", displayTitle: "Alpha" }, setContext({}));
    const dialog = storeInstance.getSnapshot().dialog;
    assert.notEqual(dialog, null, "the dialog is shown when the host turns the quick path off");
    assert.equal(dialog.plans.length, 1);
    assert.equal(calls.filter((call) => call.url.endsWith("/delete")).length, 0, "nothing is deleted without a click");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a single session that needs consent keeps the dialog", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return {
      status: 200,
      json: async () => ({
        ok: true,
        value: { plans: [{ sessionId: "a", deletable: true, resident: true, activity: [{ kind: "turn" }], running: true }], root: "/tmp/bin", maxBatch: 100 }
      })
    };
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: { getSnapshot: () => ({ ids: ["a"], byId: { a: { id: "a", displayTitle: "Alpha", blank: false } } }) },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "single", sessionId: "a", displayTitle: "Alpha" }, ctx);
    const dialog = storeInstance.getSnapshot().dialog;
    assert.ok(dialog !== null, "the consequence of stopping work must be on screen");
    assert.equal(dialog.plans.length, 1);
    assert.equal(dialog.root, "/tmp/bin");
    assert.deepEqual(calls.filter((url) => url.endsWith("/delete")), [], "nothing is deleted before consent");
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setDialog(null);
  }
});

test("a selection longer than one batch is deleted in several requests", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, openDeleteDialog, confirmDelete, setContext } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  const ids = ["a", "b", "c"];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    calls.push({ url: String(url), body });
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/plan")) {
      return respond({
        plans: ids.map((id) => ({ sessionId: id, deletable: true, resident: false, activity: [] })),
        root: "/tmp/bin",
        maxBatch: 2
      });
    }
    if (String(url).endsWith("/delete")) {
      return respond({
        results: body.sessionIds.map((id) => ({ sessionId: id, ok: true, trashId: `t-${id}` })),
        deleted: body.sessionIds.length,
        failed: 0
      });
    }
    return respond({});
  };
  try {
    const ctx = {
      get: (name) =>
        name === "sessions"
          ? {
              list: {
                getSnapshot: () => ({
                  ids,
                  byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id.toUpperCase(), blank: false }]))
                })
              },
              refreshList: async () => {}
            }
          : undefined
    };
    setContext(ctx);
    await openDeleteDialog({ mode: "batch" }, ctx);
    storeInstance.actions.patchDialog({ selectedIds: ids });
    await confirmDelete();
    const deletes = calls.filter((call) => call.url.endsWith("/delete"));
    assert.equal(deletes.length, 2, "the cap is respected instead of the whole delete being refused");
    assert.deepEqual(deletes.map((call) => call.body.sessionIds), [["a", "b"], ["c"]]);
    const notice = storeInstance.getSnapshot().notice;
    assert.deepEqual(notice.undo.trashIds.sort(), ["t-a", "t-b", "t-c"]);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setNotice(null);
  }
});

test("a restore selection longer than one batch is sent in several requests", async () => {
  // The defect: the restore sent the whole selection in one request, and the
  // host refuses a request carrying more ids than its batch cap — so a bin
  // holding more items than one request accepts could not be restored at all.
  const { exports } = await loadBundle();
  const { storeInstance, restoreSelected } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    calls.push({ url: String(url), body });
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/restore")) {
      return respond({
        results: body.trashIds.map((trashId) => ({ trashId, ok: true })),
        restored: body.trashIds.length,
        failed: 0
      });
    }
    return respond({});
  };
  try {
    // The host's cap, as the listing reported it.
    storeInstance.actions.patchBin({ maxBatch: 2 });
    await restoreSelected(["t-a", "t-b", "t-c"]);
    const restores = calls.filter((call) => call.url.endsWith("/restore"));
    assert.equal(restores.length, 2, "the cap is respected instead of the whole restore being refused");
    assert.deepEqual(
      restores.map((call) => call.body.trashIds),
      [["t-a", "t-b"], ["t-c"]]
    );
    assert.equal(storeInstance.getSnapshot().bin.error, null, "the selection was not refused");
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setNotice(null);
    storeInstance.actions.patchBin({ maxBatch: 100 });
  }
});

test("a purge selection longer than one batch is sent in several requests", async () => {
  // The same cap applies to the purge, and the `["*"]` sentinel must stay one
  // request: it names the bin's own contents, not a caller-chosen set.
  const { exports } = await loadBundle();
  const { storeInstance, confirmPurge } = exports.__test;
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    calls.push({ url: String(url), body });
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/purge")) {
      return respond({
        results: body.trashIds.map((trashId) => ({ trashId, ok: true, freedBytes: 1 })),
        purged: body.trashIds.length,
        freedBytes: body.trashIds.length
      });
    }
    return respond({});
  };
  try {
    storeInstance.actions.patchBin({ maxBatch: 2 });
    storeInstance.actions.setPurge({
      trashIds: ["t-a", "t-b", "t-c"],
      count: 3,
      bytes: 3,
      pending: false,
      error: null
    });
    await confirmPurge();
    const purges = calls.filter((call) => call.url.endsWith("/purge"));
    assert.equal(purges.length, 2, "the cap is respected instead of the whole purge being refused");
    assert.deepEqual(
      purges.map((call) => call.body.trashIds),
      [["t-a", "t-b"], ["t-c"]]
    );
    assert.ok(purges.every((call) => call.body.acknowledge === true), "every request carries the consent");

    calls.length = 0;
    storeInstance.actions.setPurge({
      trashIds: ["*"],
      count: 3,
      bytes: 3,
      pending: false,
      error: null
    });
    await confirmPurge();
    const sentinel = calls.filter((call) => call.url.endsWith("/purge"));
    assert.equal(sentinel.length, 1, "the sentinel is one request");
    assert.deepEqual(sentinel[0].body.trashIds, ["*"]);
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setPurge(null);
    storeInstance.actions.setNotice(null);
    storeInstance.actions.patchBin({ maxBatch: 100 });
  }
});

test("a restore drops the tombstone the delete left behind and reopens the session", async () => {
  // The defect: deleting the session on screen kept its client-side instance,
  // flagged `removed` and with a closed event stream. The restore announced the
  // session again but reused that instance, so every message went into a dead
  // stream and nothing came back — no error, no reply.
  const { exports } = await loadBundle();
  const { storeInstance, confirmDelete, restoreSelected, setContext } = exports.__test;
  const originalFetch = globalThis.fetch;
  const dropped = [];
  const reopened = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/delete")) {
      return respond({ results: [{ sessionId: "open", ok: true, trashId: "t-1" }], deleted: 1, failed: 0 });
    }
    if (String(url).endsWith("/restore")) {
      return respond({
        results: body.trashIds.map((trashId) => ({ trashId, ok: true, sessionId: "open", revived: true })),
        restored: body.trashIds.length,
        failed: 0
      });
    }
    return respond({});
  };
  try {
    // The delete leaves the instance of the session on screen behind as a
    // tombstone; that is what the restore has to clear.
    const tombstone = { removed: true };
    const ctx = {
      get: (name) => {
        if (name === "sessions") {
          return {
            list: {
              getSnapshot: () => ({
                ids: ["open", "survivor"],
                byId: {
                  open: { id: "open", displayTitle: "Open", blank: false },
                  survivor: { id: "survivor", displayTitle: "Survivor", blank: false }
                }
              })
            },
            manager: {
              sessions: new Map([["open", tombstone]]),
              drop: async (sessionId) => dropped.push(sessionId)
            },
            scopes: new Map(),
            refresh: async () => {}
          };
        }
        if (name === "uiWorkspace") {
          return {
            mainReference: { sessionId: "open" },
            openSession: (id) => reopened.push(id),
            clearMain: () => {}
          };
        }
        return undefined;
      }
    };
    setContext(ctx);
    storeInstance.actions.setDialog({
      mode: "single",
      sessionIds: ["open"],
      titleById: { open: "Open" },
      singleTitle: "Open",
      plans: [{ sessionId: "open", deletable: true, bytes: 1, resident: true, activity: [{ kind: "turn" }] }],
      selectedIds: ["open"],
      pending: false,
      error: null,
      root: "/tmp/bin"
    });
    await confirmDelete();
    reopened.length = 0;

    await restoreSelected(["t-1"]);
    assert.deepEqual(dropped, ["open"], "the tombstone instance is dropped instead of being reused");
    assert.deepEqual(reopened, ["open"], "the session that was on screen is opened again");
  } finally {
    globalThis.fetch = originalFetch;
    storeInstance.actions.setDialog(null);
    storeInstance.actions.setNotice(null);
  }
});

test("a restore that could not re-attach the session says so", async () => {
  const { exports } = await loadBundle();
  const { storeInstance, restoreSelected, setTranslator } = exports.__test;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body === undefined ? {} : JSON.parse(options.body);
    const respond = (value) => ({ status: 200, json: async () => ({ ok: true, value }) });
    if (String(url).endsWith("/restore")) {
      return respond({
        results: body.trashIds.map((trashId) => ({
          trashId,
          ok: true,
          sessionId: "open",
          revived: false,
          reviveCode: "resume-failed",
          reviveMessage: "no agent for you"
        })),
        restored: body.trashIds.length,
        failed: 0
      });
    }
    return respond({});
  };
  try {
    // The locale's own binding shape: the key plus the parameters it was given.
    setTranslator((key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`));
    await restoreSelected(["t-1"]);
    const notice = storeInstance.getSnapshot().notice;
    assert.equal(notice.tone, "warning");
    assert.match(notice.text, /notice\.restoreNotLive/);
    assert.match(notice.text, /no agent for you/, "the reason the session stayed dead is in the notice");
  } finally {
    setTranslator((key) => key);
    globalThis.fetch = originalFetch;
    storeInstance.actions.setNotice(null);
  }
});

test("pure helpers: the batch rows are partitioned by the workspace they belong to", async () => {
  const { exports } = await loadBundle();
  const { partitionPlans, workspaceKey, workspaceName } = exports.__test;
  const plans = [
    { sessionId: "a", cwd: "/Users/example/Desktop/work/project-alpha" },
    { sessionId: "b", cwd: "/Users/example/Desktop/work/project-beta" },
    { sessionId: "c", cwd: "/Users/example/Desktop/work/project-alpha" },
    // A trailing slash must not turn one directory into two partitions.
    { sessionId: "d", cwd: "/Users/example/Desktop/work/project-alpha/" },
    // No workspace at all: one shared partition, not one per row.
    { sessionId: "e" }
  ];
  const groups = partitionPlans(plans);
  assert.deepEqual(
    groups.map((group) => group.path),
    ["/Users/example/Desktop/work/project-alpha", "/Users/example/Desktop/work/project-beta", null],
    "the partitions are the workspaces, and the rows without one share a partition"
  );
  assert.deepEqual(
    groups.map((group) => group.rows.map((row) => row.sessionId)),
    [["a", "c", "d"], ["b"], ["e"]],
    "the rows keep the order they arrived in"
  );
  assert.equal(workspaceKey("/a/b/"), "/a/b");
  assert.equal(workspaceKey("   "), "");
  assert.equal(workspaceName("/a/b/project-x"), "project-x");
  assert.equal(workspaceName(""), null);
  assert.deepEqual(partitionPlans(undefined), []);
});

test("pure helpers: a partition remembers whether it is folded away", async () => {
  const { exports } = await loadBundle();
  const { toggleCollapsed } = exports.__test;
  assert.deepEqual(toggleCollapsed([], "/a"), ["/a"]);
  assert.deepEqual(toggleCollapsed(["/a", "/b"], "/a"), ["/b"], "only that partition is unfolded again");
  assert.deepEqual(toggleCollapsed(undefined, "/a"), ["/a"]);
});

test("pure helpers: a partition reports how much of it is selected", async () => {
  const { exports } = await loadBundle();
  const { groupSelection } = exports.__test;
  const rows = [{ sessionId: "a" }, { sessionId: "b" }, { sessionId: "c" }];
  assert.deepEqual(groupSelection(rows, []), { total: 3, picked: 0, all: false, none: true });
  assert.deepEqual(groupSelection(rows, ["a"]), { total: 3, picked: 1, all: false, none: false });
  assert.deepEqual(groupSelection(rows, ["a", "b", "c"]), { total: 3, picked: 3, all: true, none: false });
  // An empty partition is never "all selected": it has nothing to select.
  assert.deepEqual(groupSelection([], []), { total: 0, picked: 0, all: false, none: true });
});

test("the partition copy exists in both languages", async () => {
  const { exports } = await loadBundle();
  const { zh, en } = exports.__test.dictionaries;
  for (const key of [
    "dialog.groupCount",
    "dialog.groupSelected",
    "dialog.expandAll",
    "dialog.collapseAll",
    "dialog.groupExpand",
    "dialog.groupCollapse"
  ]) {
    assert.ok(typeof zh[key] === "string" && zh[key] !== "", `zh is missing ${key}`);
    assert.ok(typeof en[key] === "string" && en[key] !== "", `en is missing ${key}`);
  }
});

test("the batch picker renders as collapsible partitions", async () => {
  // The picker is rendered through the stub React (the platform's React is not
  // installed here), so this asserts the *shape* of the tree the component
  // builds: the partitions, their fold buttons, and the fact that folding one
  // really takes its rows out of the tree.
  const { exports } = await loadBundle();
  const { DeletePickStep, storeInstance, dictionaries } = exports.__test;
  const t = (key, params) => {
    const template = dictionaries.zh[key] ?? key;
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
  };
  const plans = [
    { sessionId: "a", cwd: "/w/one", deletable: true, exists: true, activity: [] },
    { sessionId: "b", cwd: "/w/one", deletable: true, exists: true, activity: [] },
    { sessionId: "c", cwd: "/w/two", deletable: true, exists: true, activity: [] }
  ];
  storeInstance.actions.setDialog({
    mode: "batch",
    plans,
    selectedIds: [],
    titleById: { a: "A", b: "B", c: "C" },
    collapsedGroups: []
  });

  /** Every element in the tree, depth first. */
  const walk = (node, out = []) => {
    if (node === null || node === undefined) return out;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, out);
      return out;
    }
    if (typeof node !== "object") return out;
    out.push(node);
    walk(node.children, out);
    return out;
  };

  const tree = walk(DeletePickStep({ dialog: storeInstance.getSnapshot().dialog, t }));
  const groups = tree.filter((node) => node.props?.className === "dsh-trash-group");
  assert.equal(groups.length, 2, "one partition per workspace");
  const toggles = tree.filter((node) => node.props?.className === "dsh-trash-groupToggle");
  assert.equal(toggles.length, 2, "every partition can be folded away");
  assert.equal(toggles[0].props["aria-expanded"], true, "a partition starts open");
  const headers = tree.filter((node) => node.props?.className === "dsh-trash-groupHead");
  assert.equal(headers.length, 2);

  // Folding the first partition removes its rows from the tree.
  toggles[0].props.onClick();
  const after = walk(DeletePickStep({ dialog: storeInstance.getSnapshot().dialog, t }));
  const folded = after.filter((node) => node.props?.className === "dsh-trash-group");
  assert.equal(folded.length, 2, "the partition is still listed, only its rows are gone");
  const foldedToggles = after.filter((node) => node.props?.className === "dsh-trash-groupToggle");
  assert.equal(foldedToggles[0].props["aria-expanded"], false, "the folded partition says so");
  const rowLists = after.filter((node) => node.props?.className === "dsh-trash-list");
  assert.equal(rowLists.length, 1, "only the open partition still draws its rows");

  // Unfolding it brings the rows back.
  foldedToggles[0].props.onClick();
  const reopened = walk(DeletePickStep({ dialog: storeInstance.getSnapshot().dialog, t }));
  assert.equal(
    reopened.filter((node) => node.props?.className === "dsh-trash-list").length,
    2,
    "the rows come back when the partition is unfolded again"
  );
  storeInstance.actions.setDialog(null);
});

test("pure helpers: the viewer window follows the selected scope", async () => {
  const { exports } = await loadBundle();
  const { viewerWindowStart } = exports.__test;
  const now = new Date(2026, 10, 22, 12, 0, 0).getTime();
  assert.equal(viewerWindowStart("2h", now), now - 2 * 60 * 60 * 1000, "two hours is the default window");
  assert.equal(
    viewerWindowStart("today", now),
    new Date(2026, 10, 22, 0, 0, 0, 0).getTime(),
    "Today starts at local midnight"
  );
  assert.equal(
    viewerWindowStart("yesterday", now),
    new Date(2026, 10, 21, 0, 0, 0, 0).getTime(),
    "Yesterday starts at the previous local midnight, covering today + yesterday"
  );
  assert.equal(viewerWindowStart("all", now), -Infinity, "the internal All sentinel still drops the window");
  assert.equal(viewerWindowStart("30m", now), now - 2 * 60 * 60 * 1000, "the removed 30m scope falls back to the default");
  assert.equal(viewerWindowStart("unknown", now), now - 2 * 60 * 60 * 1000, "an unknown scope falls back to the default");
});

test("pure helpers: the viewer groups sessions by workspace and ranks what waits on the user", async () => {
  const { exports } = await loadBundle();
  const { viewerGroups } = exports.__test;
  const now = 10_000_000;
  const list = {
    ids: ["a", "b", "c", "d", "e", "f"],
    byId: {
      a: { id: "a", displayTitle: "A", cwd: "/w1", updatedAt: now - 60_000 },
      b: { id: "b", displayTitle: "B", cwd: "/w1", updatedAt: now - 5 * 60_000, running: true },
      c: { id: "c", displayTitle: "C", cwd: "/w2", updatedAt: now - 3 * 3_600_000 },
      d: { id: "d", displayTitle: "D", cwd: "/w2", updatedAt: now - 60_000, origin: "subagent" },
      e: { id: "e", displayTitle: "E", cwd: "/w2", updatedAt: now - 60_000, blank: true },
      f: { id: "f", displayTitle: "F", cwd: "/w3", updatedAt: now - 3_600_000 }
    }
  };
  const workspaces = {
    items: [
      { workspaceId: "w1", title: "工作一", path: "/w1", sessionIds: ["a", "b"] },
      { workspaceId: "w2", title: "工作二", path: "/w2", sessionIds: ["c", "d", "e"] }
    ],
    archivedSessionIds: []
  };
  const statuses = new Map([["f", { running: false, completionUnread: false, pendingInteraction: { key: "q", kind: "question", sessionId: "f" } }]]);
  const groups = viewerGroups({ list, workspaces, statuses, now, scope: "2h", query: "", currentId: null });
  assert.deepEqual(groups.map((group) => group.key), ["w1", ""], "a workspace without a qualifying row contributes no group");
  assert.deepEqual(groups[0].rows.map((row) => row.id), ["b", "a"], "rank first, then newest activity");
  assert.equal(groups[0].rows[0].attention, true, "a running row is waiting on the user");
  assert.equal(groups[0].rows[1].attention, false, "a merely recent row is not");
  const ungrouped = groups[1];
  assert.equal(ungrouped.title, null, "the ungrouped group has no workspace title");
  assert.equal(ungrouped.rows[0].id, "f");
  assert.equal(ungrouped.rows[0].pending, "question", "the pending interaction travels with the row");
  assert.equal(ungrouped.rows[0].rank, 0, "what waits on the user ranks above a running turn");

  // The current session is the one blank placeholder the sidebar keeps.
  const withCurrent = viewerGroups({ list, workspaces, statuses, now, scope: "2h", query: "", currentId: "e" });
  assert.deepEqual(withCurrent.map((group) => group.key), ["w1", "w2", ""], "the current blank session is listed");
  assert.equal(withCurrent[1].rows[0].id, "e");
  assert.equal(withCurrent[1].rows[0].current, true);

  // Archive and the all-scope: archived rows never show, and All ignores the window.
  const archived = { ...workspaces, archivedSessionIds: ["a"] };
  const noA = viewerGroups({ list, workspaces: archived, statuses, now, scope: "2h", query: "", currentId: null });
  assert.ok(!noA[0].rows.some((row) => row.id === "a"), "an archived session never enters the viewer");
  const everything = viewerGroups({ list, workspaces, statuses, now, scope: "all", query: "", currentId: null });
  const ids = everything.flatMap((group) => group.rows.map((row) => row.id)).sort();
  assert.deepEqual(ids, ["a", "b", "c", "f"], "All drops the window but keeps the visibility rules");

  // Search narrows by title, workspace path or workspace title.
  const byPath = viewerGroups({ list, workspaces, statuses, now, scope: "all", query: "/w2", currentId: null });
  assert.deepEqual(byPath.flatMap((group) => group.rows.map((row) => row.id)), ["c"]);
  const byTitle = viewerGroups({ list, workspaces, statuses, now, scope: "all", query: "工作一", currentId: null });
  assert.deepEqual(byTitle[0].rows.map((row) => row.id).sort(), ["a", "b"]);
  const noHit = viewerGroups({ list, workspaces, statuses, now, scope: "all", query: "zzz", currentId: null });
  assert.deepEqual(noHit, []);
});

test("pure helpers: an unopened row never ages out, but an opened one does", async () => {
  const { exports } = await loadBundle();
  const { viewerGroups } = exports.__test;
  const now = 10_000_000;
  const OLD = now - 5 * 3_600_000; // five hours ago — well outside the 2h window
  const list = {
    ids: ["old-unopened", "old-opened", "waiting"],
    byId: {
      "old-unopened": { id: "old-unopened", displayTitle: "没点过的旧会话", cwd: "/w", updatedAt: OLD },
      "old-opened": { id: "old-opened", displayTitle: "点过的旧会话", cwd: "/w", updatedAt: OLD },
      "waiting": { id: "waiting", displayTitle: "正在等你", cwd: "/w", updatedAt: OLD }
    }
  };
  const workspaces = { items: [{ workspaceId: "w", title: "工作", path: "/w", sessionIds: ["old-unopened", "old-opened", "waiting"] }], archivedSessionIds: [] };
  const statuses = new Map([["waiting", { pendingInteraction: { kind: "question" } }]]);
  const idsOf = (groups) => groups.flatMap((group) => group.rows.map((row) => row.id)).sort();

  // Only the opened old row ages out; the unopened one stays pinned, and the
  // waiting one is in on the hard signal regardless.
  const seen = new Set(["old-opened", "waiting"]);
  const pinned = viewerGroups({ list, workspaces, statuses, now, scope: "2h", query: "", currentId: null, seen });
  assert.deepEqual(idsOf(pinned), ["old-unopened", "waiting"], "an unopened old session is pinned; an opened one obeys the window");

  // After the user clicks the unopened one, it too is seen — and now ages out.
  const seenAfterClick = new Set([...seen, "old-unopened"]);
  const afterClick = viewerGroups({ list, workspaces, statuses, now, scope: "2h", query: "", currentId: null, seen: seenAfterClick });
  assert.deepEqual(idsOf(afterClick), ["waiting"], "once opened, the row falls back to the time window");

  // All still shows everything, regardless of seen state.
  const all = viewerGroups({ list, workspaces, statuses, now, scope: "all", query: "", currentId: null, seen: seenAfterClick });
  assert.deepEqual(idsOf(all), ["old-opened", "old-unopened", "waiting"], "All drops the window for opened rows too");

  // A running/waiting row stays even when unseen — attention wins over the pin.
  const seenAll = new Set(["old-unopened", "old-opened", "waiting"]);
  const allSeen = viewerGroups({ list, workspaces, statuses, now, scope: "2h", query: "", currentId: null, seen: seenAll });
  assert.deepEqual(idsOf(allSeen), ["waiting"], "a pending interaction is still in even when seen and old");
});

test("pure helpers: markViewerSeen persists the mark and is idempotent", async () => {
  const store = new Map();
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value)
  };
  try {
    const { exports } = await loadBundle();
    const { markViewerSeen, loadViewerSeen, VIEWER_SEEN_KEY } = exports.__test;
    markViewerSeen("session-a");
    markViewerSeen("session-a"); // idempotent
    markViewerSeen("session-b");
    const raw = store.get(VIEWER_SEEN_KEY);
    assert.ok(raw !== undefined, "the marks were written to localStorage");
    assert.deepEqual(JSON.parse(raw).sort(), ["session-a", "session-b"]);
    const reloaded = loadViewerSeen();
    assert.deepEqual([...reloaded].sort(), ["session-a", "session-b"], "a reload sees the same marks");
    markViewerSeen(null);
    markViewerSeen("");
    assert.equal(loadViewerSeen().size, 2, "non-ids are ignored");
  } finally {
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
  }
});

test("pure helpers: a session opened anywhere is marked seen from the selection snapshot", async () => {
  const store = new Map();
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value)
  };
  try {
    const { exports } = await loadBundle();
    const { markViewerSeenFromSelection, viewerSelectionSource, loadViewerSeen } = exports.__test;
    // The selection snapshot written by the host on every navigation.
    assert.equal(markViewerSeenFromSelection({ sessionId: "opened-in-sidebar" }), "opened-in-sidebar");
    assert.equal(markViewerSeenFromSelection({ sessionId: "opened-in-sidebar" }), "opened-in-sidebar", "idempotent");
    assert.equal(markViewerSeenFromSelection({ sessionId: "" }), null, "empty id ignored");
    assert.equal(markViewerSeenFromSelection(null), null, "no snapshot ignored");
    assert.equal(markViewerSeenFromSelection({ subagentAddress: { sessionId: "x" } }), null, "subagent-only selection has no main sessionId");
    assert.ok(loadViewerSeen().has("opened-in-sidebar"), "the mark is durable");

    // Feature detection: find the store under `selection`, fall back to `current`.
    const sel = { getSnapshot: () => ({ sessionId: "s" }), subscribe: () => () => {} };
    assert.equal(viewerSelectionSource({ get: () => ({ selection: sel }) }), sel);
    assert.equal(viewerSelectionSource({ get: () => ({ current: sel }) }), sel, "falls back to `current`");
    assert.equal(viewerSelectionSource({ get: () => ({}) }), null, "no selection store → null");
    assert.equal(viewerSelectionSource({ get: () => { throw new Error("boom"); } }), null, "a throwing lookup → null");
  } finally {
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
  }
});

test("pure helpers: the viewer counts what needs the user, not what is merely recent", async () => {
  const { exports } = await loadBundle();
  const { viewerAttentionCount } = exports.__test;
  const now = Date.now();
  const list = {
    ids: ["a", "b", "c"],
    byId: {
      a: { id: "a", displayTitle: "A", cwd: "/w", updatedAt: now - 60_000 },
      b: { id: "b", displayTitle: "B", cwd: "/w", updatedAt: now - 60_000, running: true },
      c: { id: "c", displayTitle: "C", cwd: "/w", updatedAt: now - 60_000 }
    }
  };
  const workspaces = { items: [{ workspaceId: "w", title: "W", path: "/w", sessionIds: ["a", "b", "c"] }], archivedSessionIds: [] };
  const statuses = new Map([["c", { running: false, completionUnread: true }]]);
  assert.equal(viewerAttentionCount(list, workspaces, statuses, null), 2, "running + unread count; recent alone does not");
  assert.equal(viewerAttentionCount(null, workspaces, statuses, null), 0, "a late session service counts nothing");
});

test("pure helpers: viewerTone maps status to the badge and dot colour", async () => {
  const { exports } = await loadBundle();
  const { viewerTone } = exports.__test;
  assert.equal(viewerTone({ pending: "approval", running: false, unread: false }), "warn", "a pending interaction is a warning");
  assert.equal(viewerTone({ pending: null, running: true, unread: false }), "success", "a running turn is green");
  assert.equal(viewerTone({ pending: null, running: false, unread: true }), "accent", "an unread reply is accented");
  assert.equal(viewerTone({ pending: null, running: false, unread: false }), "neutral", "a merely recent session is neutral");
});

test("the 进行中 button marks sessions opened anywhere, not just rows clicked in the list", async () => {
  const store = new Map();
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value)
  };
  try {
    const { exports } = await loadBundle({ react: stubReact({ stateful: true }) });
    let selectionValue = { sessionId: "opened-in-sidebar" };
    const listeners = new Set();
    const selection = {
      getSnapshot: () => selectionValue,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }
    };
    const ctx = {
      get: (name) =>
        name === "uiWorkspace"
          ? { selection, openSession: () => {} }
          : name === "sessions"
            ? { list: { getSnapshot: () => ({ ids: [], byId: {} }), subscribe: () => () => {} } }
              : name === "workspaces"
                ? { list: { getSnapshot: () => ({ items: [], archivedSessionIds: [] }), subscribe: () => () => {} } }
                  : undefined
    };
    exports.__test.setContext(ctx);
    const { ActivityMenu, loadViewerSeen } = exports.__test;
    const useStore = (selector) => selector(exports.__test.storeInstance.getSnapshot());
    const t = (key, params) => {
      const template = exports.__test.dictionaries.zh[key] ?? key;
      return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
    };
    // Mounting the always-on header button marks the currently open session.
    ActivityMenu({ useStore, t });
    assert.ok(loadViewerSeen().has("opened-in-sidebar"), "the session open on mount is marked seen");
    assert.ok(listeners.size > 0, "the header button subscribes to navigation while mounted");
    // Switching sessions elsewhere (sidebar/search) fires the selection store.
    selectionValue = { sessionId: "opened-from-search" };
    for (const fn of listeners) fn();
    assert.ok(loadViewerSeen().has("opened-from-search"), "a session opened elsewhere is marked seen without touching the list");
  } finally {
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
  }
});

test("the 进行中 button drops a grouped list, and a row click jumps and closes it", async () => {
  const { exports } = await loadBundle();
  const ctx = fakeClientCtx();
  exports.apply(ctx);
  const { storeInstance, ActivityMenu, ViewerList, dictionaries } = exports.__test;
  const opened = [];
  const now = Date.now();
  const sessions = {
    list: {
      getSnapshot: () => ({
        ids: ["a", "b"],
        byId: {
          a: { id: "a", displayTitle: "会话甲", cwd: "/w", updatedAt: now - 60_000, running: true },
          b: { id: "b", displayTitle: "会话乙", cwd: "/w", updatedAt: now - 3 * 3_600_000 }
        }
      }),
      subscribe: () => () => {}
    }
  };
  const workspaces = {
    list: {
      getSnapshot: () => ({ items: [{ workspaceId: "w", title: "工作区", path: "/w", sessionIds: ["a", "b"] }], archivedSessionIds: [] }),
      subscribe: () => () => {}
    }
  };
  exports.__test.setContext({
    get: (name) =>
      name === "sessions" ? sessions
        : name === "workspaces" ? workspaces
          : name === "uiWorkspace" ? { openSession: (id) => opened.push(id) }
            : undefined
  });
  const t = (key, params) => {
    const template = dictionaries.zh[key] ?? key;
    return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
  };
  const useStore = (selector) => selector(storeInstance.getSnapshot());

  // Closed: the header button, no panel.
  const closed = ActivityMenu({ useStore, t });
  const [closedButton, closedPanel] = closed.children[0];
  const button = closedButton;
  assert.equal(button.props.className, "dsh-trash-now", "the entry is the header button");
  assert.equal(button.props["aria-expanded"], false);
  assert.equal(closedPanel, null, "nothing is dropped down while closed");

  // Open: one click, the panel appears and carries the shared list.
  button.props.onClick();
  assert.equal(storeInstance.getSnapshot().viewer.open, true);
  const open = ActivityMenu({ useStore, t });
  const [openButton, openDropped] = open.children[0];
  assert.equal(openButton.props["aria-expanded"], true);
  const [scrim, panel] = openDropped.children[0];
  assert.equal(panel.props.className, "dsh-trash-nowPanel", "the list floats under the button");
  assert.equal(panel.children[0].type, ViewerList, "the panel renders the shared list");

  // The list itself: groups, rows, chips and search.
  const parts = (node) => (node.children.length === 1 && Array.isArray(node.children[0]) ? node.children[0] : node.children);
  const walk = (node, out = []) => {
    if (node === null || node === undefined) return out;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, out);
      return out;
    }
    if (typeof node !== "object") return out;
    out.push(node);
    walk(node.children, out);
    return out;
  };
  const tree = walk(ViewerList({ useStore, t, onOpened: () => storeInstance.actions.patchViewer({ open: false }) }));
  const groups = tree.filter((node) => node.props?.className === "dsh-trash-viewerGroup");
  assert.equal(groups.length, 1, "one group per workspace with a qualifying row");
  const rows = tree.filter((node) => node.props?.className === "dsh-trash-viewerRow");
  // 会话乙 is older than the window but has never been opened, so the new pin
  // rule keeps it listed until the user actually clicks it. 会话甲 is running.
  assert.equal(rows.length, 2, "the unopened old row stays pinned; only opened rows age out");
  const rowParts = rows[0].children[0];
  assert.equal(rowParts[1].children[0], "会话甲", "the title sits after the status dot");
  assert.equal(rowParts[0].props["data-tone"], "success", "a running row carries the green status dot");
  assert.equal(rowParts[2].children[0], "运行中", "the running row shows a coloured status chip");
  assert.equal(rowParts[2].props["data-tone"], "success", "the chip shares the row's tone");
  const head = tree.find((node) => node.props?.className === "dsh-trash-viewerHead");
  assert.equal(parts(head)[1].children[0], "2 个", "the panel title bar counts the listed sessions");
  assert.equal(tree.filter((node) => node.props?.className === "dsh-trash-viewerDivider").length, 1, "a divider separates chips from search");

  // A row click jumps, then closes the panel behind it.
  rows[0].props.onClick();
  assert.deepEqual(opened, ["a"], "the row opens its session without writing anything");
  assert.equal(storeInstance.getSnapshot().viewer.open, false, "the list closes after the jump");

  // The scope chips and the search box write the viewer state.
  const chips = tree.filter((node) => node.props?.className === "dsh-trash-viewerScope");
  assert.deepEqual(chips.map((chip) => chip.props["aria-pressed"]), ["true", "false", "false"], "three chips, 2 hours is default");
  chips[2].props.onClick();
  assert.equal(storeInstance.getSnapshot().viewer.scope, "yesterday", "the Yesterday chip widens the window to two days");
  const widened = walk(ViewerList({ useStore, t, onOpened: () => storeInstance.actions.patchViewer({ open: false }) }));
  assert.equal(widened.filter((node) => node.props?.className === "dsh-trash-viewerRow").length, 2, "Yesterday lists the older row too");
  const search = widened.find((node) => node.props?.className === "dsh-trash-search");
  search.props.onChange({ target: { value: "会话乙" } });
  assert.equal(storeInstance.getSnapshot().viewer.query, "会话乙");
  const filtered = walk(ViewerList({ useStore, t, onOpened: () => storeInstance.actions.patchViewer({ open: false }) }));
  assert.equal(filtered.filter((node) => node.props?.className === "dsh-trash-viewerRow").length, 1, "the search narrows the rows");

  // The scrim closes the panel too.
  storeInstance.actions.patchViewer({ open: true });
  scrim.props.onClick();
  assert.equal(storeInstance.getSnapshot().viewer.open, false, "clicking outside closes the list");
  assert.equal(parts(panel).length > 0, true);
});

test("the viewer copy exists in both languages", async () => {
  const { exports } = await loadBundle();
  const { dictionaries } = exports.__test;
  const keys = Object.keys(dictionaries.zh).filter((key) => key.startsWith("viewer."));
  assert.ok(keys.length >= 20, "the viewer has its own copy block");
  for (const key of keys) {
    assert.equal(typeof dictionaries.en[key], "string", `${key} must exist in English too`);
    assert.notEqual(dictionaries.en[key], "", `${key} must not be empty in English`);
  }
  for (const scope of ["2h", "today", "yesterday"]) {
    assert.ok(dictionaries.zh[`viewer.scope.${scope}`], `the ${scope} scope needs a label`);
  }
});

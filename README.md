# 前言
这是一个纯粹的vibe coding作品，作者的代码能力约等于0，如果大家对代码感到困惑，作者感到非常抱歉。
这个仓库是作者查阅了公开分享的经验，结合agent的研究，给出提示词后agent独立完成的，同时发现公开
资料中基于welearn的脚本实在不多，故将仓库分享出来帮助大家更便捷的使用welearn平台。如果能帮助到你，
作者感到由衷的开心。
# 功能介绍
这个skill可以让agent快速了解如何填入答案。
# 使用说明
建议将这个项目的网址发送给你的agent,让你的Agent来阅读。
这个仓库只是一个说明，告诉agent在对应网站上该如何操作。而agent操作的能力需要使用者提供，这个版本是基于browser-skill (https://github.com/Tencent/BrowserSkill) 运行的，欢迎提供更多基于其它browserskill或computer-use插件的版本。
在使用过程中，可能仍然需要使用者指导agent的持续完成。
# 注意事项
主观题被设定不会填入答案，也可以让agent帮忙填入。
这些代码均由Agent在本地完成，没有向服务器发送数据。
这些代码没有攻击网站来获得答案，所有答案均暴露在网站中。
目前公开资料有提到运用脚本被判定异常，这个skill通过agent模拟真实的答题场景，降低被异常判定的风险，你可以自由地调整答题时间。
该Skill仅为救急使用，希望大家能独立完成作业。

# （下面是Agent看的内容）

# Courseware Scope Toolkit

Drive AngularJS courseware exercise pages from **BrowserSkill** (`bsk_*` tools):
read every item's answer model from the AngularJS scope tree, write answers
through `$apply`, and verify against the page's own live grading readout.

Built for agent-driven browser sessions. The primary runtime is a
[BrowserSkill](https://github.com/Tencent/BrowserSkill) daemon plus its browser
extension; the same bundle also works in DevTools or any Playwright-style
driver, but the workflow documented here assumes `bsk_*` tools.

Works against any page whose exercise widgets keep state on AngularJS scopes.
The "New College English" style courseware shells are the reference
implementation; nothing is hardwired to one vendor.

> **Read [Responsible Use](#responsible-use) before using this.**

---

## Why the scope, not the DOM

The obvious automation route is DOM events: click the blank, then click the
option. On these pages that breaks in a specific, confusing way.

Every fillable blank is a `<span class="blank">` that listens for focus, and
there is exactly **one** active focus slot for the whole page:

```
1. click blank A   →  A holds focus
2. click blank B   →  B steals focus
3. click an option →  the value lands in B, not A
```

The failure is silent and looks like "the previous blank got overwritten".
Re-reading after every fill only tells you it happened; it cannot prevent it.
Multi-step interaction plans fare no better — the target gets reported as
covered and the plan is rejected mid-way.

Writing the model sidesteps focus entirely:

```js
scope.$apply(() => { scope.blank.value = 'the answer'; });
```

No focus slot, no event ordering, no animation waits. `$apply` is mandatory:
a bare assignment updates the model but never runs the watchers, so the grader
silently does nothing.

### Where the answers come from

Each widget controller keeps its model on its scope, and that model already
contains the answer the page will grade against:

| scope property | widget | model fields |
|---|---|---|
| `choice` | single / multi select (indexed) | `value: number[]`, **`key: number[]`**, `multiple` |
| `tof` | true / false toggles | `value: string[]`, **`key: string[]`** of `'t'` / `'f'` |
| `blank` | text blanks, incl. open prompts | `value: string`, **`key: string[]`** |
| `match` | match / drag items | `value: string`, **`key: string[]`** |

`key` is what the page itself grades with. The toolkit reads it, writes it into
`value`, and never ships or fetches an answer corpus — there are zero network
calls in this library.

Because the write goes through `$apply`, the live grader updates immediately,
which gives a free end-to-end oracle: `正确率: 100%`.

---

## Architecture

```
bsk daemon  ──  Edge/Chrome extension  ──  courseware tab
                                              └── iframe: exercise page
                                                    └── AngularJS scope tree
                                                          (choice/tof/blank/match)

                                     ▲  bundle injected once per page load
                                     │
                            ┌────────┴────────┐
                            │  CST (in-page)  │
                            ├─────────────────┤
                            │ probe           │  ★ agent command layer
                            │ solve           │    envelopes never throw
                            │ fillOpen        │    bounded payloads
                            │ submit          │    next-step hints
                            └─────────────────┘
```

Module layout (`src/`):

| File | Role |
|---|---|
| `utils.js` | iframe resolution, key-shape normalisation, accuracy readout |
| `scope.js` | BFS over the scope tree, `$apply` wrapper |
| `adapters.js` | one object per widget family (the extension point) |
| `read.js` | snapshots: items, families, open-ended prompts |
| `solve.js` | `solveAll` (idempotent) + `fillOpenEnded` |
| `submit.js` | submit detection + confirm-dialog override |
| `agent.js` | the `CST.agent` dispatcher over all of the above |

---

## Quick start (BrowserSkill)

### 0. Prerequisites

```bash
# daemon must be resident; the extension pairs to it automatically
bsk daemon start --foreground
```

Keep that command in a background job — it must stay alive for the whole
session. Then confirm the tool family is available in your agent runtime.

### 1. Open a session and borrow the courseware tab

```text
bsk_session start
  → sessionId: <sid>

bsk_tabs list scope=all
  → find the courseware tab, note its tabId

bsk_tabs borrow session=<sid> tabId=<tabId>

bsk_session sync session=<sid>
  → context_id: <ctx>
```

`sync` is what gives you the `contextId` used by every later action. A blank or
`about:blank` tab cannot be observed — if you see
`Page frames cannot be observed: 0 (about:)`, you are synced to the wrong tab;
borrow the real courseware tab and sync again.

### 2. Inject the bundle

The bundle is one file: `dist/courseware-scope.iife.js` (~38 KB). Inject it into
the **exercise frame's main world**, because that is where `angular` lives.

```text
bsk_interact evaluate session=<sid> contextId=<ctx>
  expression: <contents of dist/courseware-scope.iife.js>
```

The bundle is an IIFE that attaches `window.CST` to whichever window evaluates
it — so evaluate it in the frame, and `CST` is available there.

If you are evaluating in the frame you do **not** need `frameSelector` on any
later call. If you evaluate in the top page, pass
`{ frameSelector: 'iframe[name="contentFrame"]' }` instead.

**Practical note:** a 38 KB expression is unwieldy to paste per page. Two
better options:

- Host the bundle on localhost and inject a tag:
  `const s = document.createElement('script'); s.src = 'http://127.0.0.1:PORT/bundle.js'; document.head.append(s);`
- Or keep one prepared string in your agent's tool config and reuse it.

### 3. Drive it

Each command is **one** `evaluate` call. Read the returned `value`, then follow
its `hint`.

```text
bsk_interact evaluate session=<sid> contextId=<ctx>
  expression: (async () => CST.agent('probe', { frameSelector: 'iframe[name="contentFrame"]' }))()
```

```json
{
  "ok": true,
  "action": "probe",
  "families": { "indexed-choice": 4, "boolean-toggle": 5, "text-blank": 10 },
  "totalItems": 19,
  "answered": 0,
  "alreadyCorrect": 0,
  "openEnded": 3,
  "accuracy": 0,
  "hint": "run agentSolve with the same opts to fill keyed items"
}
```

Then:

```text
expression: (async () => CST.agent('solve', { frameSelector: 'iframe[name="contentFrame"]' }))()
```

```json
{
  "ok": true, "action": "solve",
  "scoped": 16, "written": 16, "verified": 16, "failed": 0,
  "openEnded": 3, "accuracyBefore": 0, "accuracyAfter": 88,
  "hint": "run agentFillOpenEnded with 3 paragraphs"
}
```

Open-ended prompts have no key, so give them real prose:

```text
expression: (async () => CST.agent('fillOpen', {
  frameSelector: 'iframe[name="contentFrame"]',
  answers: ['First paragraph…', 'Second paragraph…', 'Third paragraph…']
}))()
```

Then submit — `agent('submit')` installs the confirm override internally for the
duration, so a native `confirm()` will not stall the call:

```text
expression: (async () => CST.agent('submit', { frameSelector: 'iframe[name="contentFrame"]' }))()
```

```json
{
  "ok": true, "action": "submit",
  "submitted": true, "hasReset": true, "hasKey": true,
  "accuracy": 100, "lastSubmittedAt": "2026-12-07 18:59:02",
  "hint": "page is recorded; safe to navigate"
}
```

### 4. Clean up

```text
bsk_tabs return session=<sid> tabId=<tabId>
bsk_session stop session=<sid>
```

---

## The command contract

```ts
CST.agent(action: string, opts?: object): Promise<Envelope>

type Envelope = {
  ok: boolean;
  action: string;
  // success payload (varies per action), or:
  error?: string;   // ≤ 200 chars
  hint?: string;    // the exact next command
}
```

Three invariants an agent loop can rely on:

1. **Never rejects.** Every failure comes back as `ok:false` with `error`. A
   rejected promise inside a tool call is a dead turn; an envelope is retryable.
2. **Bounded payload.** Previews truncate at 48 chars, lists cap at 20 entries,
   `snapshot` takes an explicit `{ limit }`.
3. **Hint on dead ends.** When a step cannot finish, `hint` names the next
   command and what to pass.

| Command | Purpose |
|---|---|
| `probe` | bind the page and report families, counts, open-ended count, accuracy |
| `solve` | fill every keyed item; reports `verified/scoped` and `openEnded` |
| `snapshot` | per-item `current` vs `expected`, previewed (`{ limit }`) |
| `fillOpen` | write authored prose into open prompts (`{ answers: string[] }`) |
| `blanks` | compact readback of every `.blank` |
| `submit` | submit with confirm handling; returns recording state |

Button labels are matched case-insensitively in English and Chinese:
`submit / 提交 / 提交答案 / 交卷`, `reset / 重做 / 重置 / 再做一次`,
`key / 答案 / 查看答案 / 显示答案`. A missing Submit button alone is not taken
as proof of success — the page may simply not be ready yet — so `submitState`
requires a reset/key button or a "last submitted at" stamp.

### Decision rules

| Observation | Action |
|---|---|
| `solve.verified === solve.scoped` | done with keyed items → `fillOpen` if `openEnded > 0`, else `submit` |
| `solve.verified < solve.scoped` | rerun `solve` once (idempotent, retries failed writes) |
| still short after retry | run `snapshot`, report the `matches:false` items to the user — do **not** guess |
| `fillOpen.skipped > 0` | you passed fewer paragraphs than prompts; ask the user, never fabricate filler |
| `submit.submitted === false` | report `lastSubmittedAt` (`null` = not recorded) and stop |
| anything navigated | page scopes are new → re-inject and re-`probe` |

---

## BrowserSkill specifics

These are the things that actually bite in a `bsk_*` session.

### Evaluating without an observation

`bsk_interact evaluate` normally wants a strict observation from `sync`. Two
ways through:

- Pass the sync reply's **top-level** `observation_id` (not
  `observation.observation_id`), or
- State what the script relies on with `expect` and omit `observationId`:

```
expression: (async () => CST.agent('probe', { frameSelector: 'iframe[name="contentFrame"]' }))()
expect: [{ target: 'iframe[name="contentFrame"]', field: 'exists', equals: true }]
```

The `expect` form is the right choice here: pages re-render between calls, and
an exact business condition (`the frame exists`) survives that.

### One command per evaluate

Do **not** batch several `CST.agent` calls into one expression. You lose the
hint chain and the per-step failure visibility — the whole point of the
envelope contract. One evaluate, read `value`, decide, next evaluate.

### Native confirm dialogs

Every submit raises `客观题的作答只能提交一次，是否继续提交？`. `agent('submit')`
overrides `confirm()` for the duration of the call and restores it in a
`finally` block, so the call does not hang and the override cannot leak.

If you prefer driver-native handling instead:

```text
bsk_assist dialog-status
  → dialogId
bsk_assist dialog-accept dialogId=<id>
```

Either works; do not do both for the same dialog.

### User activity and hand-back

If the person touches the tab mid-run, actions are rejected with
`User activity revoked this action`. Recover with:

```text
bsk_session wait-user session=<sid> timeoutMs=25000   # the cap is 25000
bsk_session sync session=<sid>
```

Then replan from a fresh `probe`. **Never replay the revoked action** — the
page state may have changed underneath it.

### Frame replacement

Navigating to another exercise rebuilds the iframe. Refs and `contextId` go
stale and `sync` reports `baseline_reason: frame_replaced`. Re-`sync`, then
re-inject the bundle (new frame means a new `window`, so `CST` is gone).

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Page frames cannot be observed: 0 (about:)` | synced to a blank tab | borrow the real tab, `sync` again |
| `This action requires an unused strict observation` | evaluate with no `observationId` and no `expect` | add `expect` on a stable condition |
| `angular is not present on this page` | injected into the shell page, not the frame | evaluate inside the frame, or pass `frameSelector` |
| `selector matched no element` | wrong frame selector | list iframes in the page, use the real one |
| `iframe is cross-origin, cannot read its document` | frame is on another origin | inject directly into that frame and omit `frameSelector` |
| `solve` fills 0 items but page has questions | widgets use a scope property no adapter covers | `snapshot` + DevTools inspect → add an adapter (see below) |
| accuracy stuck at 0 after `solve` | writes landed outside `$apply` | always use `CST.agent`/`solveAll`, never bare assignment |
| `User activity revoked this action` | the person used the tab | `wait-user` → `sync` → replan |
| `cooperation timeoutMs must be an integer in 0..25000` | wait too long | the cap is 25 s; loop instead |

---

## Adding a widget family

Inspect a live controller in DevTools:

```js
angular.element($0).scope()          // find the scope holding the model
```

Then add one adapter in `src/adapters.js`:

```js
const dragAdapter = {
  name: 'drag-sort',
  prop: 'sorter',                       // scope.sorter holds the model
  controllerKey: 'key',
  normaliseKey: (key) => key.slice(),   // e.g. ['c','a','b']
  isAnswered: (m) => Array.isArray(m.value) && m.value.length > 0,
  write: (m, v) => { m.value = v.slice(); },
  verify: (m, k) => JSON.stringify(m.value) === JSON.stringify(k),
};
```

Register it in `ADAPTERS`. Discovery, snapshot, solve and verify pick it up with
no further changes.

---

## Multi-page runs

For a whole course (many exercise pages):

```js
for (const itemId of pageIds) {
  await navigate(itemId);                       // platform-specific
  await injectBundle();                         // new frame → re-inject
  const probe = await agentCall('probe');
  if (!probe.ok) { log.skip(itemId, probe.error); continue; }

  const solved = await agentCall('solve');
  if (solved.openEnded > 0) { /* authored prose path */ }

  const done = await agentCall('submit');
  log.page(itemId, done.accuracy, done.submitted);
}
```

The toolkit makes no network calls itself, but the platform's grading endpoints
see every submit — pace yourself between pages.

---

## Library API

The full API is in `docs/`; these are the pieces worth knowing.

**Discovery** (`src/scope.js`) — `getInjector`, `getRootScope`, `walkScopes`,
`collectScopes`, `applyChange`.

**Reading** (`src/read.js`) — `snapshotItems`, `countByFamily`, `collectItems`,
`snapshotOpenEnded`.

**Writing** (`src/solve.js`) — `solveAll(root, { doc, settleMs, retries })`,
`fillOpenEnded(root, answers)`, `readBlanks(doc)`.

> `solveAll` polls accuracy from `options.doc`, which should be the **frame**
> document — the readout lives in the frame, not the shell.

**Submission** (`src/submit.js`) — `clickSubmit`, `submitState`, `submit`,
`autoAcceptConfirms`.

See [`docs/agent-integration.md`](docs/agent-integration.md) for Playwright and
MCP wiring, [`docs/notes.md`](docs/notes.md) for the reasoning behind each
design choice, and [`skill/SKILL.md`](skill/SKILL.md) for the agent-facing
manifest you can load directly into a skill-aware runtime.

---

## Development

```bash
node scripts/build.mjs   # bundle dist/courseware-scope.iife.js
node test/run.mjs        # offline tests against a scope-tree stub
```

No dependencies to install. The 18 tests need no browser: they fabricate
AngularJS-shaped scopes (with `$$childHead` / `$$nextSibling` links) and assert
on the walk, adapters, snapshot, solve, open-ended handling, the agent envelope
contract, submit-label detection (English and Chinese), plus smoke tests that
the shipped `dist/` is a valid script exposing exactly the public API. CI runs
both steps on Node 18/20/22.

The bundler is deliberately auditable: `dist/` is a textual concatenation of
`src/` in dependency order plus a small export shim, so the shipped file is
exactly the sum of its sources.

---

## Responsible use

This toolkit was written to understand how a specific courseware platform
represents exercises internally. Whatever you do with it:

- **You are accountable for your own submissions.** Working through exercises
  is how the material is meant to be learned; automating it defeats the point
  and may violate your institution's or the platform's terms of service.
- **No answer corpus.** The toolkit reads the key the page itself exposes for
  grading. It ships no answers, fetches nothing, and makes zero network calls.
- **Not for distributing answers.** Don't build anything on top of this whose
  purpose is mass-producing completed coursework for other people.
- **Respect the platform.** Rate-limit yourself, don't hammer the grading
  endpoints, and stop if the platform asks you to.

If your goal is learning the material, close this repo and open the textbook.

---

## License

[MIT](LICENSE)

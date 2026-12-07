---
name: courseware-scope-toolkit
description: Drive AngularJS courseware exercise pages (fill blanks, choose options, submit) through the page's own scope tree. Use when the user asks to complete, answer, solve or submit exercises on a courseware/e-learning page rendered inside an iframe, or when a page exposes an AngularJS app with exercise widgets.
version: 1.0.0
---

# Courseware Scope Toolkit — Agent Skill

You are driving a courseware exercise page. This skill gives you a command
layer (`CST.agent`) that never throws and always tells you what to do next.

## Setup (once per page)

Inject the bundle into the page, then bind it:

```js
// 1. paste the entire dist/courseware-scope.iife.js content, then:
// 2. bind the exercise iframe and verify the page is supported:
const probe = await CST.agent('probe', { frameSelector: 'iframe[name="contentFrame"]' });
```

If `probe.ok === false`, read `error`:
- `angular is not present` → wrong frame or page not loaded; try the top
  document (`{}` with no frameSelector) or re-run after load.
- `selector matched no element` → list iframes and pick another selector.

## The command loop

Every command returns `{ ok, action, ...payload }` or
`{ ok:false, action, error, hint }`. **Always read `hint`** — it names the
exact next command.

```text
probe → solve → [fillOpen] → submit
```

| Command | When | Returns that matter |
|---|---|---|
| `probe` | first on every page | `families`, `totalItems`, `openEnded`, `accuracy` |
| `solve` | page has keyed items | `verified/scoped`, `openEnded`, `accuracyAfter` |
| `snapshot` | debugging a `solve` mismatch | per-item `current` vs `expected` |
| `fillOpen` | `solve.openEnded > 0` | `filled`, `skipped` |
| `blanks` | verifying what is on the page | `values[]` (preview) |
| `submit` | everything filled | `submitted`, `hasReset`, `accuracy` |

### Typical session

```js
const opts = { frameSelector: 'iframe[name="contentFrame"]' };

const probe = await CST.agent('probe', opts);
if (!probe.ok) throw new Error(probe.error);

const solved = await CST.agent('solve', opts);
// → { ok:true, verified:14, scoped:14, openEnded:3, hint:'run agentFillOpenEnded with 3 paragraphs' }

if (solved.openEnded > 0) {
  // YOU must author these: one paragraph per prompt, page order.
  await CST.agent('fillOpen', { ...opts, answers: [
    'My first paragraph…',
    'My second paragraph…',
    'My third paragraph…',
  ]});
}

const done = await CST.agent('submit', opts);
// → { ok:true, submitted:true, hasReset:true, accuracy:100 }
```

## Decision rules

- **`solve.verified === solve.scoped`** → keyed items done. Go to `fillOpen`
  if `openEnded > 0`, else `submit`.
- **`solve.verified < solve.scoped`** → rerun `solve` once (it is idempotent
  and retries failed writes). Still short? Run `snapshot` and look at the
  items with `matches:false` — report them to the user rather than guessing.
- **`fillOpen.skipped > 0`** → you passed fewer paragraphs than prompts. Ask
  the user for the missing answers; never fabricate filler.
- **`submit.submitted === false`** → the page may need manual confirmation;
  report `lastSubmittedAt` (null means not recorded) and stop.
- **Never navigate mid-session.** Binding is per-load; after any navigation
  re-run `probe`.

## Open-ended prompts

`solve` skips prompts whose key is a placeholder ("Answers will vary."). They
have no answer key. Write substantive prose (2–5 sentences, on-topic); do not
write the placeholder back, do not write one-liners. If the user gave you
source material, paraphrase it; otherwise ask the user.

## Envelope budget

Envelopes are capped so agent context does not blow up: previews truncate at
48 chars, `blanks` lists at most 20 values, `snapshot` takes `{limit}`.
Full-fidelity reads (all items, all blanks) are available through the
low-level API (`CST.snapshotItems`, `CST.readBlanks`) when a hint tells you
the envelope is not enough.

## Ethics (non-negotiable)

- The toolkit reads the answer key the page exposes for its own grading. It
  ships no answers and makes zero network calls.
- Do not use this to mass-produce completed coursework for others, and do not
  hide its use from the user. The person you are helping is accountable for
  what gets submitted under their name.
- If the platform or the user's institution forbids automation, stop.

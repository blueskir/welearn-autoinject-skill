# Agent Integration Guide

How to wire `CST.agent` into different agent runtimes. The contract is
identical everywhere: **one dispatcher, envelope results, next-step hints**.

## The contract

```ts
CST.agent(action: string, opts?: object): Promise<Envelope>

type Envelope = {
  ok: boolean;
  action: string;
  // success payload (varies per action) OR:
  error?: string;   // truncated to 200 chars
  hint?: string;    // exact next command + args
}
```

Three invariants your agent loop can rely on:

1. **Never rejects.** Every failure is `ok:false` with `error`.
2. **Bounded payload.** Previews ≤ 48 chars, lists ≤ 20 entries, snapshots
   take an explicit `{limit}`.
3. **Hint on dead ends.** When a command cannot finish, `hint` names the next
   command.

## Reference loop (pseudocode)

```python
inject(dist_iife)                        # once per page load
state = evaluate("CST.agent('probe')")   # bind + census

while True:
    if not state['ok']:
        if can_fix(state): continue      # e.g. wrong frameSelector
        report_to_user(state); break

    hint = state.get('hint', '')
    if 'agentFillOpenEnded' in hint:
        answers = ask_user_for_open_answers(state['openEnded'])
        state = evaluate(f"CST.agent('fillOpen', {{answers: {answers}}})")
    elif 'agentSubmit' in hint:
        state = evaluate("CST.agent('submit')")
    elif 'agentSolve' in hint or state['action'] == 'probe':
        state = evaluate("CST.agent('solve')")
    elif state.get('submitted'):
        break                            # recorded, done
    else:
        report_to_user(state); break
```

## Playwright / Puppeteer

```js
import { readFileSync } from 'node:fs';
const bundle = readFileSync('dist/courseware-scope.iife.js', 'utf8');

// 1. Inject into the iframe's main world. Playwright:
const frame = page.frames().find(f => f.name() === 'contentFrame');
await frame.evaluate(bundle);

// 2. Drive it. Pass NO frameSelector — we are already inside the frame.
const probe = await frame.evaluate(() => CST.agent('probe'));
if (!probe.ok) throw new Error(probe.error);

const solved = await frame.evaluate(() => CST.agent('solve'));
if (solved.openEnded > 0) {
  const answers = await askUserForProse(solved.openEnded); // your UX
  await frame.evaluate((a) => CST.agent('fillOpen', { answers: a }), answers);
}

// 3. Handle the native confirm. Two options:
//    a) driver-native (preferred):
page.on('dialog', (d) => d.accept());
const done = await frame.evaluate(() => CST.agent('submit'));
//    b) toolkit override (submit already does this internally):
//       autoAcceptConfirms is installed/disposed inside agent('submit').
```

**Frame notes.**
- Injecting into the *top* page works only if the iframe is same-origin;
  otherwise inject directly into the frame (as above) and omit
  `frameSelector` from every call.
- After any navigation, the page's scopes are new — re-inject and re-`probe`.

## BrowserSkill (bsk_*)

```text
bsk_session start → bsk_tabs borrow → bsk_session sync (get contextId)

# inject: one evaluate with the bundle text (unverified or with expect on
# an existing marker), e.g.
bsk_interact evaluate expression=<bundle>

# drive: each command is one evaluate
bsk_interact evaluate expression="CST.agent('probe', {frameSelector:'iframe[name=\"contentFrame\"]'})"
bsk_interact evaluate expression="CST.agent('solve')"
# ... read envelope.hint, issue the next command ...

# native confirm: agent('submit') overrides confirm() internally for the
# duration, so no dialog handling is needed; otherwise:
bsk_assist dialog-status → bsk_assist dialog-accept
```

Keep each `evaluate` to a **single** `CST.agent` call. Batching several
commands in one script defeats the envelope contract — you lose the hint chain
and partial-failure visibility.

## Claude / MCP tool shape

If you expose the toolkit as an MCP tool, map it 1:1:

```json
{
  "name": "courseware_command",
  "inputSchema": {
    "type": "object",
    "properties": {
      "action": { "enum": ["probe", "solve", "snapshot", "fillOpen", "blanks", "submit"] },
      "frameSelector": { "type": "string" },
      "answers": { "type": "array", "items": { "type": "string" } },
      "limit": { "type": "number" },
      "timeoutMs": { "type": "number" }
    },
    "required": ["action"]
  }
}
```

The tool implementation is literally `page.evaluate((a, o) => CST.agent(a, o), action, opts)`
plus bundle injection. The envelope serialises straight to the tool result.

## Multi-page runs

For a whole course (many SCO pages):

```js
for (const scoId of pageIds) {
  await navigateTo(scoId);                    // platform-specific
  await frame.evaluate(bundle);               // re-inject: scopes are new
  const probe = await frame.evaluate(() => CST.agent('probe'));
  if (!probe.ok) { log.skip(scoId, probe.error); continue; }

  const solved = await frame.evaluate(() => CST.agent('solve'));
  if (solved.openEnded > 0) { /* user-authored prose path */ }

  const done = await frame.evaluate(() => CST.agent('submit'));
  log.page(scoId, done.accuracy, done.submitted);
}
```

Rate-limit between pages; the toolkit makes no network calls itself, but the
platform's grading endpoints see every submit.

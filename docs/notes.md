# Notes from the field

Things learned the hard way while driving real courseware pages. Kept here
because they generalise beyond this toolkit.

## Why DOM clicking fails and scope writes work

The exercise iframe renders every fillable blank as a `<span class="blank">`
that listens for focus. There is exactly **one** active focus slot. Automating
"click blank, then click option" therefore does this:

1. Click blank A → A holds focus.
2. Click blank B → B steals focus.
3. Click option → the value lands in **B**, not A.

Worse, the value does not land where the click "looked" — it lands wherever the
focus was when the option was picked, which is why scripted runs silently
overwrite the previous blank. Re-reading after every fill only tells you it
happened; it cannot prevent it.

Writing to the model sidesteps focus entirely:

```js
scope.$apply(() => { scope.blank.value = 'the answer'; });
```

No focus slot, no event ordering, no waiting for animations. The `$apply` call
is mandatory — assignment without it updates the model but the watchers (and
the grader) never run, so the change silently does nothing visible.

## The scope tree is the index

AngularJS links scopes with `$$childHead` / `$$nextSibling`. One BFS from
`$rootScope` reaches every widget controller in the document, in a few
hundred visits for a typical page. No `querySelector` guessing, no per-widget
selectors to maintain — a new widget skin just needs its scope property added
to an adapter.

Guards worth keeping:

- **De-duplicate by model, not scope.** Several DOM nodes share one controller
  scope; counting scopes inflates the item count.
- **Bound the walk** (`limit`, default 20 000) so a pathological page cannot
  hang the run.
- **Never let one scope's exception kill the traversal** — wrap `visit`.

## Keys arrive in several shapes

The same conceptual "expected answer" appears as:

- `['pose']` — plain string in an array
- `[2]` / `[0, 3, 5]` — option indices, already sorted
- `['t']` — boolean token (case varies: `'t'`, `'T'`, `'True'`)
- `{ text: '…' }` — wrapped objects, sometimes HTML fragments

Normalising once, in `utils.js`, keeps every adapter one-liner simple.

## Grading is live, use it as the oracle

Most pages recompute `正确率: NN%` on every `$digest`. That gives a free
end-to-end check: write, wait, re-read the number. It also surfaces surprises
that a per-item verify would miss, for example:

- **Pre-checked answers can be wrong.** A page may arrive with option 1
  already ticked ("done for you") and it may not be in the key. `solveAll`
  fixes it because it writes the full key array, not a delta.
- **Multi-select scoring is per option, not per item.** A 6-item tick page can
  report `正确率: 38%` before any click — that is 3 of 8 correct option slots.
  Writing the full key array still lands 100%, since the model is replaced
  wholesale.

## Open-ended prompts are detectable

Writing prompts carry a placeholder key (`"Answers will vary."`, sometimes a
full sample answer). Regex-matching the key distinguishes them from scored
blanks, which matters because writing the placeholder into the model looks
like a successful fill and quietly pollutes the submission.

## Submission guards

The shell wraps submit in a native `confirm()`. Two safe routes:

1. Answer the dialog natively (Playwright `page.on('dialog')`, BrowserSkill
   `dialog-accept`, etc.).
2. `autoAcceptConfirms(doc)` — a temporary override with a disposer. It is
   tab-local and reversible, but it answers *every* confirm while installed,
   so install it immediately before `submit()` and dispose right after.

Success is detectable without scraping messages: the Submit button disappears,
a Reset button and often a `Key` toggle appear, and a "last submitted at"
timestamp is stamped into the page. `submitState()` returns all of them.

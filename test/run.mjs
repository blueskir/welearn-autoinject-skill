/**
 * Offline tests for the built bundle.
 *
 * No browser and no dependencies: the dist file is executed in a `node:vm`
 * sandbox, and the AngularJS scope tree is fabricated from plain objects.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distPath = join(root, 'dist', 'courseware-scope.iife.js');
const distCode = readFileSync(distPath, 'utf8');

// ── harness ────────────────────────────────────────────────────────────────

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

function load(document) {
  const sandbox = { console, setTimeout, clearTimeout };
  if (document) sandbox.document = document;
  createContext(sandbox);
  runInContext(distCode, sandbox, { filename: distPath });
  return sandbox.CST;
}

function makeScope(props = {}, children = []) {
  const scope = {
    ...props,
    $$childHead: null,
    $$nextSibling: null,
    $apply(fn) {
      fn();
    },
    $digest() {},
  };
  children.forEach((child, index) => {
    child.$$nextSibling = children[index + 1] || null;
  });
  if (children[0]) scope.$$childHead = children[0];
  return scope;
}

function makeDoc(rootScope) {
  const doc = {
    body: { innerText: '正确率: 100%' },
    defaultView: {
      angular: {
        element: () => ({
          injector: () => ({
            get: (name) => (name === '$rootScope' ? rootScope : null),
          }),
        }),
      },
      confirm: () => false,
    },
    querySelector: (selector) =>
      selector === '[ng-app]' || selector === '[data-ng-app]' ? {} : null,
    querySelectorAll: (selector) => {
      if (selector === 'button') return doc._buttons;
      if (selector === '.blank') return doc._blanks;
      return [];
    },
    _buttons: [],
    _blanks: [],
  };
  return doc;
}

function makeFixture() {
  const choice = { value: [], key: [2, 1], multipleScoreMode: true };
  const toggle = { value: [], key: ['t', 'f'] };
  const blank = { value: '', key: 'pose' };
  const open = { value: '', key: 'Answers will vary.' };

  const rootScope = makeScope({}, [
    makeScope({ choice }),
    makeScope({ tof: toggle }),
    makeScope({ blank }),
    makeScope({ blank: open }),
  ]);

  const doc = makeDoc(rootScope);
  doc._blanks = [{ textContent: 'pose' }, { value: 'essay' }];
  return { rootScope, doc, choice, toggle, blank, open };
}

const json = (value) => JSON.stringify(value);

// ── bundle hygiene ─────────────────────────────────────────────────────────

test('dist contains no leftover module syntax', () => {
  assert.doesNotMatch(distCode, /^[ \t]*import\b/m);
  assert.doesNotMatch(distCode, /^[ \t]*export\b/m);
});

test('dist is a valid script and exposes the public API', () => {
  const CST = load();
  for (const name of [
    'resolveDocument',
    'getRootScope',
    'walkScopes',
    'collectScopes',
    'applyChange',
    'snapshotItems',
    'countByFamily',
    'collectItems',
    'snapshotOpenEnded',
    'solveAll',
    'fillOpenEnded',
    'readBlanks',
    'clickSubmit',
    'submitState',
    'submit',
    'autoAcceptConfirms',
    'agent',
  ]) {
    assert.equal(typeof CST[name], 'function', `${name} should be exported`);
  }
});

test('internal helpers do not leak onto CST', () => {
  const CST = load();
  assert.equal(CST.sleep, undefined);
  assert.equal(CST.clonePlain, undefined);
  assert.equal(CST.DEFAULT_RETRIES, undefined);
});

// ── discovery / reading ────────────────────────────────────────────────────

test('walkScopes reaches every child scope once', () => {
  const { rootScope, choice, toggle } = makeFixture();
  const CST = load();
  const seen = [];
  const visited = CST.walkScopes(rootScope, (scope) => {
    if (scope.choice === choice || scope.tof === toggle) seen.push(scope);
  });
  assert.equal(visited, 5);
  assert.equal(seen.length, 2);
});

test('countByFamily counts the four fixtures', () => {
  const { rootScope } = makeFixture();
  const CST = load();
  assert.equal(
    json(CST.countByFamily(rootScope)),
    json({ 'indexed-choice': 1, 'boolean-toggle': 1, 'text-blank': 2 }),
  );
});

test('snapshotItems reports current vs expected', () => {
  const { rootScope } = makeFixture();
  const CST = load();
  const items = CST.snapshotItems(rootScope);
  assert.equal(items.length, 4);
  assert.equal(items.filter((item) => item.matches).length, 0);
  assert.equal(items.filter((item) => item.answered).length, 0);
});

test('open-ended prompts are detected by placeholder key', () => {
  const { rootScope } = makeFixture();
  const CST = load();
  const open = CST.snapshotOpenEnded(rootScope);
  assert.equal(open.length, 1);
  assert.equal(open[0].placeholder, 'Answers will vary.');
});

// ── writing ────────────────────────────────────────────────────────────────

test('solveAll writes the key and verifies against live grading', async () => {
  const { rootScope, doc, choice, toggle, blank, open } = makeFixture();
  const CST = load(doc);

  const report = await CST.solveAll(rootScope, { doc, settleMs: 0 });
  assert.equal(report.scoped, 3);
  assert.equal(report.written, 3);
  assert.equal(report.verified, 3);
  assert.equal(report.openEnded, 1);
  assert.equal(report.accuracyBefore, 100);
  assert.equal(report.accuracyAfter, 100);

  // Indices are written as a set, even when the key arrives unsorted.
  assert.equal(json(choice.value), json([1, 2]));
  assert.equal(json(toggle.value), json(['t', 'f']));
  assert.equal(blank.value, 'pose');
  assert.equal(open.value, '', 'open-ended prompt must be left untouched');
});

test('solveAll is idempotent on an already solved page', async () => {
  const { rootScope, doc } = makeFixture();
  const CST = load(doc);

  await CST.solveAll(rootScope, { doc, settleMs: 0 });
  const second = await CST.solveAll(rootScope, { doc, settleMs: 0 });

  assert.equal(second.verified, 3);
  assert.equal(second.written, 0, 'a second run must perform no writes');
});

test('fillOpenEnded writes caller prose, in page order', async () => {
  const { rootScope, open } = makeFixture();
  const CST = load();

  const report = await CST.fillOpenEnded(rootScope, ['My essay.'], { settleMs: 0 });
  assert.equal(report.filled, 1);
  assert.equal(report.skipped, 0);
  assert.equal(open.value, 'My essay.');
});

test('fillOpenEnded reports missing paragraphs instead of inventing text', async () => {
  const { rootScope } = makeFixture();
  const CST = load();
  const report = await CST.fillOpenEnded(rootScope, [], { settleMs: 0 });
  assert.equal(report.filled, 0);
  assert.equal(report.skipped, 1);
});

// ── agent envelopes ────────────────────────────────────────────────────────

test('agent probe → solve → fillOpen → blanks', async () => {
  const { rootScope, doc, open } = makeFixture();
  const CST = load(doc);

  const probe = await CST.agent('probe', { doc });
  assert.equal(probe.ok, true);
  assert.equal(probe.totalItems, 4);
  assert.equal(probe.openEnded, 1);
  assert.equal(probe.accuracy, 100);

  const snap = await CST.agent('snapshot', { doc, limit: 2 });
  assert.equal(snap.total, 4);
  assert.equal(snap.items.length, 2);

  const solved = await CST.agent('solve', { doc });
  assert.equal(solved.ok, true);
  assert.equal(solved.scoped, 3);
  assert.equal(solved.verified, 3);
  assert.match(solved.hint, /agentFillOpenEnded/);

  const filled = await CST.agent('fillOpen', { doc, answers: ['A paragraph.'] });
  assert.equal(filled.filled, 1);
  assert.equal(filled.skipped, 0);
  assert.match(filled.hint, /agentSubmit/);
  assert.equal(open.value, 'A paragraph.');

  const blanks = await CST.agent('blanks', { doc });
  assert.equal(blanks.total, 2);
  assert.equal(json(blanks.values), json(['pose', 'essay']));
});

test('agent fillOpen without answers fails with a hint', async () => {
  const { doc } = makeFixture();
  const CST = load(doc);
  const result = await CST.agent('fillOpen', { doc });
  assert.equal(result.ok, false);
  assert.match(result.error, /answers/);
  assert.ok(result.hint);
});

test('agent unknown action never throws', async () => {
  const CST = load();
  const result = await CST.agent('does-not-exist');
  assert.equal(result.ok, false);
  assert.match(result.hint, /probe/);
});

test('agent returns ok:false + hint on an unsupported page', async () => {
  const badDoc = {
    body: {},
    defaultView: {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const CST = load(badDoc);
  const result = await CST.agent('probe');
  assert.equal(result.ok, false);
  assert.match(result.error, /angular/i);
  assert.ok(result.hint);
});

// ── submission ─────────────────────────────────────────────────────────────

test('submit detects the English submit/reset flow', async () => {
  const { doc } = makeFixture();
  let clicked = 0;
  doc.body.innerText = '正确率: 0%';
  doc._buttons = [
    {
      textContent: 'Submit',
      offsetParent: {},
      click() {
        clicked += 1;
        doc._buttons = [{ textContent: 'Reset', offsetParent: {}, click() {} }];
        doc.body.innerText = '正确率: 100%\n上次在 2026-01-02 03:04 提交';
      },
    },
  ];

  const CST = load(doc);
  const result = await CST.agent('submit', { doc, timeoutMs: 1000, pollMs: 5 });

  assert.equal(clicked, 1);
  assert.equal(result.ok, true);
  assert.equal(result.submitted, true);
  assert.equal(result.hasReset, true);
  assert.equal(result.accuracy, 100);
  assert.match(result.lastSubmittedAt, /2026/);
});

test('clickSubmit and submitState accept Chinese labels', () => {
  const { doc } = makeFixture();
  let clicked = 0;
  doc._buttons = [
    {
      textContent: '提交',
      offsetParent: {},
      click() {
        clicked += 1;
        doc._buttons = [
          { textContent: '重做', offsetParent: {}, click() {} },
          { textContent: '答案', offsetParent: {}, click() {} },
        ];
        doc.body.innerText = '正确率: 100%\n上次在 2026-01-02 03:04 提交';
      },
    },
  ];

  const CST = load(doc);
  assert.equal(CST.clickSubmit(doc), true);
  assert.equal(clicked, 1);

  const state = CST.submitState(doc);
  assert.equal(state.submitted, true);
  assert.equal(state.hasReset, true);
  assert.equal(state.hasKey, true);
});

test('submitState does not claim success when no submit button exists yet', () => {
  const { doc } = makeFixture();
  doc._buttons = [];
  doc.body.innerText = '';
  const CST = load(doc);
  const state = CST.submitState(doc);
  assert.equal(state.submitted, false);
  assert.equal(state.hasSubmit, false);
});

// ── runner ─────────────────────────────────────────────────────────────────

let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

console.log(`\n${tests.length - failed}/${tests.length} passed`);
if (failed > 0) process.exit(1);

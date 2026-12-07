/**
 * Agent facade — the machine-facing command layer.
 *
 * Design goals, in order:
 *
 * 1. Never throw. Every command returns an envelope; a rejected promise in an
 *    agent loop is a dead turn, an envelope with `ok:false` is a retryable one.
 * 2. Small payloads. An agent burns context per observation, so envelopes cap
 *    themselves (preview strings, item indices instead of full objects) and
 *    put the full data behind a `dataKey` the agent may fetch on demand.
 * 3. Next-step hints. When a command can't finish, `hint` names the exact
 *    next command and its arguments, so the agent doesn't have to guess.
 *
 * All commands accept a plain options object and return
 * `{ ok, action, ...payload }`. On failure: `{ ok:false, error, hint? }`.
 */

import { resolveDocument, readAccuracy, sleep } from './utils.js';
import { getRootScope } from './scope.js';
import { snapshotItems, countByFamily, snapshotOpenEnded } from './read.js';
import { solveAll, fillOpenEnded, readBlanks } from './solve.js';
import { autoAcceptConfirms, clickSubmit, submitState } from './submit.js';

const PREVIEW_LEN = 48;
const MAX_BLANKS_IN_ENVELOPE = 20;

/** Cap a string for envelope display. */
function preview(value, max = PREVIEW_LEN) {
  const str = value === null || value === undefined ? '' : String(value);
  return str.length <= max ? str : str.slice(0, max - 1) + '…';
}

/** Wrap a command body: catch everything, normalise the envelope. */
async function envelope(action, body) {
  try {
    const payload = await body();
    return { ok: true, action, ...payload };
  } catch (err) {
    return {
      ok: false,
      action,
      error: preview(err?.message || String(err), 200),
      hint: 'inspect error and retry; run agentProbe to rebind the page',
    };
  }
}

/**
 * Resolve `{doc?, frameSelector?}` to a document + root scope.
 *
 * @param {object} [opts]
 * @param {Document} [opts.doc]
 * @param {string} [opts.frameSelector]
 * @returns {{ doc: Document, root: any }}
 */
function bindPage(opts = {}) {
  const doc = resolveDocument(opts.doc || opts.frameSelector || null);
  return { doc, root: getRootScope(doc) };
}

// ── commands ────────────────────────────────────────────────────────────────

/**
 * `probe` — bind a page and describe what is on it.
 *
 * Run this first: it tells you whether the page is supported, what widget
 * families it holds, how many items are keyed vs open-ended, and the current
 * accuracy readout.
 *
 * @param {object} [opts] `{ doc?, frameSelector? }`
 */
export function agentProbe(opts = {}) {
  return envelope('probe', async () => {
    const { doc, root } = bindPage(opts);
    const families = countByFamily(root);
    const open = snapshotOpenEnded(root);
    const items = snapshotItems(root);
    return {
      frameSelector: typeof opts.frameSelector === 'string' ? opts.frameSelector : null,
      families,
      totalItems: items.length,
      answered: items.filter((i) => i.answered).length,
      alreadyCorrect: items.filter((i) => i.matches).length,
      openEnded: open.length,
      accuracy: readAccuracy(doc),
      hint: 'run agentSolve with the same opts to fill keyed items',
    };
  });
}

/**
 * `solve` — fill every keyed item from the page's own answer key.
 *
 * @param {object} [opts] `{ doc?, frameSelector?, settleMs?, retries? }`
 */
export function agentSolve(opts = {}) {
  return envelope('solve', async () => {
    const { doc, root } = bindPage(opts);
    const report = await solveAll(root, { ...opts, doc });
    return {
      scoped: report.scoped,
      written: report.written,
      verified: report.verified,
      failed: report.scoped - report.verified,
      openEnded: report.openEnded,
      accuracyBefore: report.accuracyBefore,
      accuracyAfter: report.accuracyAfter,
      details: report.details.map(({ family, verified }) => ({ family, verified })),
      hint:
        report.verified === report.scoped
          ? report.openEnded > 0
            ? `run agentFillOpenEnded with ${report.openEnded} paragraphs`
            : 'run agentSubmit'
          : 'rerun agentSolve (it is idempotent) or inspect agentSnapshot',
    };
  });
}

/**
 * `snapshot` — per-item state, compact.
 *
 * @param {object} [opts] `{ doc?, frameSelector?, limit? }`
 */
export function agentSnapshot(opts = {}) {
  return envelope('snapshot', async () => {
    const { doc, root } = bindPage(opts);
    const items = snapshotItems(root);
    const limit = opts.limit ?? items.length;
    return {
      total: items.length,
      items: items.slice(0, limit).map(({ family, current, expected, answered, matches }) => ({
        family,
        current: preview(Array.isArray(current) ? JSON.stringify(current) : current),
        expected: preview(Array.isArray(expected) ? JSON.stringify(expected) : expected),
        answered,
        matches,
      })),
      accuracy: readAccuracy(doc),
    };
  });
}

/**
 * `fillOpen` — write caller-authored prose into open-ended prompts.
 *
 * @param {object} opts `{ answers: string[], doc?, frameSelector? }`
 */
export function agentFillOpenEnded(opts = {}) {
  return envelope('fillOpen', async () => {
    if (!Array.isArray(opts.answers)) {
      return { ok: false, action: 'fillOpen', error: 'answers: string[] is required', hint: 'one paragraph per open prompt, in page order' };
    }
    const { root } = bindPage(opts);
    const report = await fillOpenEnded(root, opts.answers);
    return {
      ...report,
      hint:
        report.skipped > 0
          ? `${report.skipped} prompts had no matching answer — pass more paragraphs`
          : 'run agentSubmit',
    };
  });
}

/**
 * `blanks` — readback of every `.blank` on the page.
 *
 * @param {object} [opts] `{ doc?, frameSelector? }`
 */
export function agentBlanks(opts = {}) {
  return envelope('blanks', async () => {
    const doc = resolveDocument(opts.doc || opts.frameSelector || null);
    const all = readBlanks(doc);
    return {
      total: all.length,
      values: all.slice(0, MAX_BLANKS_IN_ENVELOPE).map((v) => preview(v)),
      truncated: all.length > MAX_BLANKS_IN_ENVELOPE,
    };
  });
}

/**
 * `submit` — click Submit and poll until the shell records the attempt.
 *
 * Installs the confirm override for the duration, then removes it.
 *
 * @param {object} [opts] `{ doc?, frameSelector?, timeoutMs?, pollMs? }`
 */
export function agentSubmit(opts = {}) {
  return envelope('submit', async () => {
    const doc = resolveDocument(opts.doc || opts.frameSelector || null);
    const dispose = autoAcceptConfirms(doc);
    try {
      const before = submitState(doc);
      clickSubmit(doc);
      const deadline = Date.now() + (opts.timeoutMs ?? 8000);
      let state = before;
      while (!state.submitted && Date.now() < deadline) {
        await sleep(opts.pollMs ?? 250);
        state = submitState(doc);
      }
      return {
        submitted: state.submitted,
        hasReset: state.hasReset,
        hasKey: state.hasKey,
        accuracy: state.accuracy,
        lastSubmittedAt: state.lastSubmittedAt,
        hint: state.submitted ? 'page is recorded; safe to navigate' : 'increase timeoutMs or submit manually',
      };
    } finally {
      dispose();
    }
  });
}

// ── dispatcher ──────────────────────────────────────────────────────────────

const COMMANDS = {
  probe: agentProbe,
  solve: agentSolve,
  snapshot: agentSnapshot,
  fillOpen: agentFillOpenEnded,
  blanks: agentBlanks,
  submit: agentSubmit,
};

/**
 * Run one agent command by name.
 *
 * The single entry point an agent loop needs:
 *
 * ```js
 * const result = await CST.agent('solve', { frameSelector: 'iframe[name="contentFrame"]' });
 * if (!result.ok) console.error(result.error, result.hint);
 * ```
 *
 * @param {string} action one of: probe | solve | snapshot | fillOpen | blanks | submit
 * @param {object} [opts]
 * @returns {Promise<{ok: boolean, action: string, ...}>}
 */
export function agent(action, opts = {}) {
  const command = COMMANDS[action];
  if (!command) {
    return Promise.resolve({
      ok: false,
      action,
      error: `unknown action '${action}'`,
      hint: `valid actions: ${Object.keys(COMMANDS).join(' | ')}`,
    });
  }
  return command(opts);
}

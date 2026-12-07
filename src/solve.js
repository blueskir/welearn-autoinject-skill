/**
 * Writing answers through the page's own models.
 *
 * Two rules govern everything here:
 *
 * 1. Never invent an answer. Every write is sourced from the page's own
 *    expected-answer field (`key`) unless the caller explicitly supplies one
 *    (open-ended prompts).
 * 2. Always write inside `$apply`, otherwise Angular watchers — including the
 *    grader — never see the change.
 */

import { applyChange } from './scope.js';
import { collectItems } from './read.js';
import {
  DEFAULT_RETRIES,
  DEFAULT_SETTLE_MS,
  OPEN_ENDED_KEY,
  clonePlain,
  readAccuracy,
  sleep,
  toAnswerString,
} from './utils.js';

/**
 * @typedef {object} WriteReport
 * @property {string} family
 * @property {unknown} written value committed to the model
 * @property {boolean} verified whether a re-read matches the expected answer
 */

/**
 * @typedef {object} SolveReport
 * @property {number} scoped number of scored items attempted
 * @property {number} written items that needed at least one write
 * @property {number} verified writes that re-read as correct
 * @property {WriteReport[]} details per-item detail
 * @property {number|null} accuracyBefore accuracy readout before the run
 * @property {number|null} accuracyAfter accuracy readout after the run
 * @property {number} openEnded count of open-ended prompts left untouched
 */

/**
 * Fill every keyed item on the page from the page's own answer key.
 *
 * Open-ended prompts are skipped: their `key` holds a placeholder such as
 * "Answers will vary." rather than a gradeable answer. Use `fillOpenEnded`
 * for those.
 *
 * @param {any} rootScope
 * @param {object} [options]
 * @param {Document} [options.doc] document whose accuracy readout to poll
 *   (defaults to the global `document`; pass the iframe document when solving
 *   inside a frame)
 * @param {number} [options.settleMs] wait after the last write so live grading
 *   catches up (default 600 ms, some graders debounce)
 * @param {number} [options.retries] re-attempt writes that did not verify
 * @returns {Promise<SolveReport>}
 */
export async function solveAll(rootScope, options = {}) {
  const settleMs = options.settleMs ?? 600;
  const retries = options.retries ?? DEFAULT_RETRIES;
  // Accuracy is read from the bound document, which may be an iframe — the
  // global `document` is the shell page and shows no readout.
  const doc = options.doc || document;

  const accuracyBefore = readAccuracy(doc);
  const allItems = collectItems(rootScope);
  const items = allItems.filter(({ adapter, model }) => {
    if (adapter.name !== 'text-blank') return true;
    return !OPEN_ENDED_KEY.test(toAnswerString(model[adapter.controllerKey]));
  });

  /** @type {WriteReport[]} */
  const details = [];
  let written = 0;
  let verified = 0;

  for (const { adapter, scope, model } of items) {
    const expected = model[adapter.controllerKey];
    const value = adapter.normaliseKey(expected);

    let ok = adapter.verify(model, expected);
    let wroteThisItem = false;
    for (let attempt = 0; attempt <= retries && !ok; attempt += 1) {
      try {
        applyChange(scope, () => adapter.write(model, value));
        wroteThisItem = true;
      } catch {
        break;
      }
      if (settleMs) await sleep(Math.min(settleMs, DEFAULT_SETTLE_MS + attempt * 200));
      ok = adapter.verify(model, expected);
    }
    if (wroteThisItem) written += 1;
    if (ok) verified += 1;

    details.push({
      family: adapter.name,
      written: clonePlain(value),
      verified: ok,
    });
  }

  if (settleMs) await sleep(settleMs);
  const accuracyAfter = readAccuracy(doc);

  return {
    scoped: items.length,
    written,
    verified,
    details,
    accuracyBefore,
    accuracyAfter,
    openEnded: allItems.length - items.length,
  };
}

/**
 * Write user-authored text into every open-ended prompt on the page.
 *
 * Open-ended prompts (writing tasks) carry no answer key: their `key` field
 * holds a placeholder such as "Answers will vary." They must be filled with
 * real prose supplied by the caller, one entry per prompt in DOM order.
 *
 * @param {any} rootScope
 * @param {string[]} answers one paragraph per open-ended prompt
 * @param {object} [options]
 * @param {number} [options.settleMs]
 * @returns {Promise<{ filled: number, skipped: number, lengths: number[] }>}
 */
export async function fillOpenEnded(rootScope, answers, options = {}) {
  const settleMs = options.settleMs ?? 600;
  const buckets = collectItems(rootScope);

  // Open-ended items are blank scopes whose key is a placeholder.
  const openScopes = [];
  for (const { adapter, scope, model } of buckets) {
    if (adapter.name !== 'text-blank') continue;
    const key = toAnswerString(model[adapter.controllerKey]);
    if (OPEN_ENDED_KEY.test(key)) {
      openScopes.push({ scope, model });
    }
  }

  /** @type {number[]} */
  const lengths = [];
  let filled = 0;
  let skipped = 0;

  openScopes.forEach(({ scope, model }, index) => {
    const text = answers[index];
    if (!text) {
      skipped += 1;
      lengths.push(toAnswerString(model.value).length);
      return;
    }
    applyChange(scope, () => {
      model.value = String(text);
    });
    filled += 1;
    lengths.push(String(text).length);
  });

  if (settleMs && filled) await sleep(settleMs);
  return { filled, skipped, lengths };
}

/**
 * Read back every blank on the page, for post-write verification.
 *
 * Works for both scope-backed blanks and plain DOM textareas, since some skins
 * bypass the scope for free-text fields and rely on `ng-model` bindings only.
 *
 * @param {Document} doc
 * @returns {string[]}
 */
export function readBlanks(doc) {
  const nodes = [...doc.querySelectorAll('.blank')];
  return nodes.map((node) => {
    if (node.value !== undefined) return String(node.value).trim();
    return toAnswerString(node.textContent);
  });
}

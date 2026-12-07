/**
 * Reading the live state of every item on the page.
 */

import { ADAPTERS, adapterForScope, expectedAnswer } from './adapters.js';
import { collectScopes } from './scope.js';
import { OPEN_ENDED_KEY, toAnswerString } from './utils.js';

/**
 * @typedef {object} ItemSnapshot
 * @property {string} family adapter name
 * @property {string} prop scope property the adapter keys off
 * @property {unknown} current writable value currently stored on the model
 * @property {unknown} expected the answer the page itself considers correct
 * @property {boolean} answered whether the model already holds something
 * @property {boolean} matches whether current equals expected
 */

/**
 * Snapshot every item on the page.
 *
 * @param {any} rootScope
 * @returns {ItemSnapshot[]}
 */
export function snapshotItems(rootScope) {
  const props = ADAPTERS.map((a) => a.prop);
  const buckets = collectScopes(rootScope, props);

  /** @type {ItemSnapshot[]} */
  const out = [];
  const seenModels = new Set();

  for (const adapter of ADAPTERS) {
    for (const scope of buckets[adapter.prop] || []) {
      const model = scope[adapter.prop];
      if (!model || seenModels.has(model)) continue;
      seenModels.add(model);

      const expectedRaw = expectedAnswer(adapter, model);
      const current = adapter.normaliseKey(model.value);
      const expected = adapter.normaliseKey(expectedRaw);
      out.push({
        family: adapter.name,
        prop: adapter.prop,
        current,
        expected,
        answered: adapter.isAnswered(model),
        matches: adapter.verify(model, expectedRaw),
      });
    }
  }
  return out;
}

/**
 * Count items by family, useful for a quick "what is on this page" probe.
 *
 * @param {any} rootScope
 * @returns {Record<string, number>}
 */
export function countByFamily(rootScope) {
  const counts = {};
  for (const item of snapshotItems(rootScope)) {
    counts[item.family] = (counts[item.family] || 0) + 1;
  }
  return counts;
}

/**
 * Collect every scope that carries a resolvable item, paired with its adapter.
 *
 * @param {any} rootScope
 * @returns {{ adapter: import('./adapters.js').Adapter, scope: any, model: any }[]}
 */
export function collectItems(rootScope) {
  const props = ADAPTERS.map((a) => a.prop);
  const buckets = collectScopes(rootScope, props);

  /** @type {{ adapter: import('./adapters.js').Adapter, scope: any, model: any }[]} */
  const out = [];
  const seenModels = new Set();

  // Walk in adapter order so output is deterministic.
  for (const adapter of ADAPTERS) {
    for (const scope of buckets[adapter.prop] || []) {
      const model = scope[adapter.prop];
      if (!model || seenModels.has(model)) continue;
      seenModels.add(model);
      out.push({ adapter, scope, model });
    }
  }
  return out;
}

/**
 * Summarise open-ended prompts, which have no keyed answer.
 *
 * These are the writing tasks whose expected value is a placeholder such as
 * "Answers will vary." They are reported separately so they are never mistaken
 * for a scoring failure.
 *
 * @param {any} rootScope
 * @returns {{ index: number, placeholder: string, currentLength: number }[]}
 */
export function snapshotOpenEnded(rootScope) {
  const buckets = collectScopes(rootScope, ['blank']);
  /** @type {{ index: number, placeholder: string, currentLength: number }[]} */
  const out = [];
  const seenModels = new Set();

  for (const scope of buckets.blank || []) {
    const model = scope.blank;
    if (!model || seenModels.has(model)) continue;
    seenModels.add(model);

    const expected = toAnswerString(expectedAnswer(
      /** @type {any} */ ({ controllerKey: 'key' }),
      model,
    ));
    if (!OPEN_ENDED_KEY.test(expected)) continue;

    out.push({
      index: out.length,
      placeholder: expected,
      currentLength: toAnswerString(model.value).length,
    });
  }
  return out;
}

/**
 * The item families this toolkit understands.
 *
 * Each adapter describes one widget's controller shape. Adding support for a new
 * skin means adding an adapter entry, not editing the driver.
 */

import { toAnswerString, toBoolTokens, toIndexArray } from './utils.js';

/**
 * @typedef {object} Adapter
 * @property {string} name human-readable family name
 * @property {string} prop controller property on the scope
 * @property {string} controllerKey property holding the expected answer
 * @property {(key: unknown) => unknown} normaliseKey expected answer -> writable value
 * @property {(model: any) => boolean} isAnswered whether the model already holds a value
 * @property {(model: any, value: unknown) => void} write commit a normalised value
 * @property {(model: any, key: unknown) => boolean} verify value matches expected
 */

/**
 * Widgets that write their state through a `value` field.
 *
 * Covers indexed multi/single choice (`value: number[]`, `key: number[]`) and
 * true/false toggles (`value: string[]`, `key: string[]` of `'t'`/`'f'`).
 *
 * @param {string} name
 * @param {{ tokenMode?: boolean }} [options]
 * @returns {Adapter}
 */
function indexOrTokenAdapter(name, options = {}) {
  const tokenMode = Boolean(options.tokenMode);
  /** @type {(key: unknown) => unknown} */
  const normalise = tokenMode
    ? (key) => toBoolTokens(key)
    : (key) => toIndexArray(key);

  return {
    name,
    prop: tokenMode ? 'tof' : 'choice',
    controllerKey: tokenMode ? 'key' : 'key',
    normaliseKey: normalise,
    isAnswered(model) {
      const value = model?.value;
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    },
    write(model, value) {
      const list = /** @type {unknown[]} */ (value);
      model.value = list.slice();
    },
    verify(model, key) {
      const expected = normalise(key);
      const actual = Array.isArray(model?.value) ? model.value.slice() : [];
      if (expected.length !== actual.length) return false;

      if (tokenMode) {
        // Toggles are ordered: 't','f' is not the same answer as 'f','t'.
        return expected.every((entry, i) => String(entry) === String(actual[i]));
      }

      // Choice indices are a set, so compare order-insensitively.
      const expectedNums = expected.map(Number).sort((a, b) => a - b);
      const actualNums = actual.map(Number).sort((a, b) => a - b);
      return expectedNums.every((entry, i) => entry === actualNums[i]);
    },
  };
}

const choiceAdapter = indexOrTokenAdapter('indexed-choice');
const toggleAdapter = indexOrTokenAdapter('boolean-toggle', { tokenMode: true });

/** Text-in blanks, including the ones rendered as contenteditable spans. */
const blankAdapter = /** @type {Adapter} */ ({
  name: 'text-blank',
  prop: 'blank',
  controllerKey: 'key',
  normaliseKey: (key) => toAnswerString(key),
  isAnswered(model) {
    return toAnswerString(model?.value) !== '';
  },
  write(model, value) {
    model.value = String(value);
  },
  verify(model, key) {
    const expected = toAnswerString(key);
    const actual = toAnswerString(model?.value);
    return actual === expected;
  },
});

/** Match/drag items, where the expected answer may be a single label. */
const matchAdapter = /** @type {Adapter} */ ({
  name: 'match',
  prop: 'match',
  controllerKey: 'key',
  normaliseKey: (key) => toAnswerString(key),
  isAnswered(model) {
    return toAnswerString(model?.value) !== '';
  },
  write(model, value) {
    model.value = String(value);
  },
  verify(model, key) {
    return toAnswerString(model?.value) === toAnswerString(key);
  },
});

/**
 * Known adapters in probe order.
 *
 * Order matters only for diagnostics; each adapter keys off a distinct scope
 * property, so a scope matches at most one of them in practice.
 *
 * @type {Adapter[]}
 */
export const ADAPTERS = [choiceAdapter, toggleAdapter, blankAdapter, matchAdapter];

/**
 * Resolve which adapter a scope belongs to.
 *
 * @param {any} scope
 * @returns {Adapter|null}
 */
export function adapterForScope(scope) {
  for (const adapter of ADAPTERS) {
    if (scope && scope[adapter.prop]) return adapter;
  }
  return null;
}

/**
 * Read the expected answer off a controller without mutating it.
 *
 * @param {Adapter} adapter
 * @param {any} model
 * @returns {unknown}
 */
export function expectedAnswer(adapter, model) {
  return model?.[adapter.controllerKey];
}

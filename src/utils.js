/**
 * Small helpers shared by the rest of the toolkit.
 *
 * Everything here must stay side-effect free and dependency free: the bundle
 * is injected into arbitrary pages, so a single missing global would break the
 * whole run.
 */

/** Default wait after a write, in milliseconds. */
export const DEFAULT_SETTLE_MS = 400;

/** Default number of retries before giving up on a write. */
export const DEFAULT_RETRIES = 2;

/** Placeholder text that marks an open-ended (unscored) prompt. */
export const OPEN_ENDED_KEY = /answers?\s+will\s+vary|sample answer|reference answer/i;

/**
 * Resolve a document through an optional iframe.
 *
 * Courseware shells usually host the exercise in a same-origin iframe. Passing
 * a selector lets callers reach it without hardcoding a platform-specific name.
 *
 * @param {Document|string|null|undefined} source
 *   - `Document`: used as-is.
 *   - selector string: resolved against `document`.
 *   - nullish: `document`.
 * @returns {Document}
 * @throws {Error} when a selector is given but matches no element or the
 *   matched iframe is cross-origin (its `contentDocument` is null).
 */
export function resolveDocument(source) {
  if (source && typeof source === 'object' && typeof source.querySelectorAll === 'function') {
    return source;
  }
  if (!source) return document;

  const el = document.querySelector(source);
  if (!el) throw new Error(`selector matched no element: ${source}`);

  const isFrame = String(el.tagName || '').toUpperCase() === 'IFRAME';
  if (!isFrame) return el.ownerDocument || document;

  let doc = null;
  try {
    doc = el.contentDocument;
  } catch {
    doc = null;
  }
  if (!doc) {
    throw new Error(`iframe is cross-origin, cannot read its document: ${source}`);
  }
  return doc;
}

/** @param {number} ms */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Normalise anything answer-ish into a trimmed string.
 *
 * Keys arrive in several shapes depending on the widget type: plain strings,
 * numbers, `{ text }` wrappers, HTML nodes, or arrays of any of those.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function toAnswerString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const str = toAnswerString(entry);
      if (str) return str;
    }
    return '';
  }
  if (typeof value === 'object') {
    for (const field of ['text', 'value', 'keyString', 'label', 'content']) {
      if (field in value) {
        const str = toAnswerString(/** @type {any} */ (value)[field]);
        if (str) return str;
      }
    }
  }
  return '';
}

/**
 * Normalise a choice key into an array of option indices.
 *
 * Single-select widgets store `[2]`; multi-select widgets store `[0,3,5]`.
 * A bare number is accepted for convenience.
 *
 * @param {unknown} value
 * @returns {number[]}
 */
export function toIndexArray(value) {
  if (value === null || value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  const out = [];
  for (const entry of list) {
    // Reject null / '' / booleans instead of letting Number() coerce them to 0.
    let num;
    if (typeof entry === 'number') num = entry;
    else if (typeof entry === 'string' && entry.trim() !== '') num = Number(entry);
    else continue;
    if (Number.isInteger(num) && num >= 0 && !out.includes(num)) out.push(num);
  }
  return out.sort((a, b) => a - b);
}

/**
 * Normalise a true/false key into the widget's own token vocabulary.
 *
 * Different widgets use different case and spelling, so we compare lowercase
 * and let the caller decide the final token.
 *
 * @param {unknown} value
 * @returns {string[]} e.g. `['t']`, `['f']`
 */
export function toBoolTokens(value) {
  const list = Array.isArray(value) ? value : [value];
  const out = [];
  for (const entry of list) {
    const str = toAnswerString(entry).toLowerCase();
    if (!str) continue;
    const token = str[0];
    if ((token === 't' || token === 'f') && !out.includes(token)) out.push(token);
  }
  return out;
}

/**
 * Collect the text a grader exposes near a blank.
 *
 * Multiple selector spellings are supported because skins differ.
 *
 * @param {Element} node a `.blank`-like element
 * @returns {string}
 */
export function nearbyKeyText(node) {
  if (!node) return '';
  const host = node.closest?.('et-blank, .wrapper, li, p') || node.parentElement;
  if (!host) return '';
  const keyNode = host.querySelector?.('.key');
  return keyNode ? toAnswerString(keyNode.textContent) : '';
}

/**
 * Read the page's own accuracy readout, if it shows one.
 *
 * Courseware skins commonly print `正确率: 75%` (or "Accuracy") live as soon as
 * an item is answered, which makes it a ready-made oracle.
 *
 * @param {Document} doc
 * @returns {number|null} percentage, or null when the page shows no readout
 */
export function readAccuracy(doc) {
  const body = doc?.body;
  const text = body?.innerText || body?.textContent;
  if (!text) return null;
  const match =
    text.match(/正确率[:：]\s*(\d+(?:\.\d+)?)\s*%/) ||
    text.match(/accuracy[:：]\s*(\d+(?:\.\d+)?)\s*%/i);
  return match ? Number(match[1]) : null;
}

/**
 * Deep-clone plain data so a failed write cannot corrupt the source model.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function clonePlain(value) {
  if (Array.isArray(value)) return /** @type {any} */ (value.map(clonePlain));
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = clonePlain(v);
    return /** @type {any} */ (out);
  }
  return value;
}

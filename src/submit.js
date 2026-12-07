/**
 * Submit and confirm-flow helpers.
 *
 * The courseware shell wraps submission in a native `confirm()` dialog that
 * must be accepted before the attempt is recorded. Real users click through
 * it; automated runs need either a scripted override or an automation driver
 * that can answer the dialog.
 */

import { readAccuracy } from './utils.js';
import { sleep } from './utils.js';

/**
 * Install a one-shot confirm override.
 *
 * This only affects the page in the current tab and is removed by the returned
 * disposer. Use it when your automation driver cannot answer native dialogs,
 * and be aware it suppresses *every* confirm on the page while active.
 *
 * @param {Document} doc
 * @returns {() => void} disposer that restores the original confirm
 */
export function autoAcceptConfirms(doc) {
  const view = doc.defaultView;
  if (!view) return () => {};
  const original = view.confirm;
  /** @type {any} */ (view).confirm = () => true;
  return () => {
    try {
      /** @type {any} */ (view).confirm = original;
    } catch {
      /* window may have navigated away already */
    }
  };
}

/** Labels used by the reference shells; matching is case-insensitive. */
const SUBMIT_LABELS = ['submit', '提交', '提交答案', '交卷'];
const RESET_LABELS = ['reset', '重做', '重置', '再做一次'];
const KEY_LABELS = ['key', '答案', '查看答案', '显示答案'];

/** Normalise a button's visible label for comparison. */
function label(button) {
  return String(button?.textContent || '').trim().toLowerCase();
}

/** @param {string[]} labels @param {string[]} texts */
function hasLabel(labels, texts) {
  return texts.some((text) => labels.includes(text));
}

/**
 * Click the visible Submit button, if the page still shows one.
 *
 * @param {Document} doc
 * @returns {boolean} whether a visible submit button was found and clicked
 */
export function clickSubmit(doc) {
  const buttons = [...doc.querySelectorAll('button')];
  const submit = buttons.find(
    (b) => SUBMIT_LABELS.includes(label(b)) && b.offsetParent !== null,
  );
  if (!submit) return false;
  submit.click();
  return true;
}

/**
 * Detect the post-submit state.
 *
 * A submitted page shows some or all of: a `Reset` button instead of `Submit`,
 * an answer-key toggle, or a "last submitted at" stamp. Accuracy readouts that
 * were absent before submission may also appear.
 *
 * @param {Document} doc
 * @returns {{ submitted: boolean, hasSubmit: boolean, hasReset: boolean, hasKey: boolean, accuracy: number|null, lastSubmittedAt: string|null }}
 */
export function submitState(doc) {
  const body = doc.body;
  const text = body?.innerText || body?.textContent || '';
  const buttons = [...doc.querySelectorAll('button')];
  const texts = buttons.map(label);
  const stamp = text.match(/上次在\s*([0-9: -]+)\s*提交/) || text.match(/submitted\s+at[:\s]*([0-9: -]+)/i);
  const hasSubmit = hasLabel(SUBMIT_LABELS, texts);
  const hasReset = hasLabel(RESET_LABELS, texts);
  const hasKey = hasLabel(KEY_LABELS, texts);
  return {
    // A missing Submit button alone is not proof: the page may not be ready.
    submitted: Boolean(stamp) || hasReset || (!hasSubmit && hasKey),
    hasSubmit,
    hasReset,
    hasKey,
    accuracy: readAccuracy(doc),
    lastSubmittedAt: stamp ? stamp[1] : null,
  };
}

/**
 * Submit and wait for the shell to record the attempt.
 *
 * Combines `clickSubmit` with polling for the post-submit state. If your
 * driver cannot answer the native confirm, install `autoAcceptConfirms` first.
 *
 * @param {Document} doc
 * @param {object} [options]
 * @param {number} [options.timeoutMs] overall wait (default 8000)
 * @param {number} [options.pollMs] poll interval (default 250)
 * @returns {Promise<ReturnType<typeof submitState>>}
 */
export async function submit(doc, options = {}) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const pollMs = options.pollMs ?? 250;

  clickSubmit(doc);
  const deadline = Date.now() + timeoutMs;
  let state = submitState(doc);

  while (!state.submitted && Date.now() < deadline) {
    await sleep(pollMs);
    state = submitState(doc);
  }
  return state;
}

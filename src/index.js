/**
 * courseware-scope-toolkit — browser-side entry point.
 *
 * Import the named exports directly when bundling, or load `dist/` to get the
 * IIFE build that attaches everything to `window.CST`.
 */

export { resolveDocument } from './utils.js';
export {
  getInjector,
  getRootScope,
  walkScopes,
  collectScopes,
  applyChange,
} from './scope.js';
export { ADAPTERS, adapterForScope, expectedAnswer } from './adapters.js';
export {
  snapshotItems,
  countByFamily,
  collectItems,
  snapshotOpenEnded,
} from './read.js';
export { solveAll, fillOpenEnded, readBlanks } from './solve.js';
export {
  autoAcceptConfirms,
  clickSubmit,
  submitState,
  submit,
} from './submit.js';
export {
  agent,
  agentProbe,
  agentSolve,
  agentSnapshot,
  agentFillOpenEnded,
  agentBlanks,
  agentSubmit,
} from './agent.js';

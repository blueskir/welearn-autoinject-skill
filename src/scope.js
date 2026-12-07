/**
 * AngularJS scope discovery.
 *
 * The whole approach rests on one fact: every widget controller keeps its
 * answer model on its scope, and that model already contains the keyed answer.
 * Reaching the scopes is therefore a traversal problem, not a scraping problem.
 */

/**
 * Get the AngularJS injector for a document.
 *
 * @param {Document} doc
 * @param {string} [appSelector] selector for the bootstrap root; defaults to
 *   `[ng-app]`. Some shells put `ng-app` on `<html>` or use `ng-app="name"`.
 * @returns {any} $injector
 * @throws {Error} when the page is not an AngularJS app
 */
export function getInjector(doc, appSelector = '[ng-app]') {
  const view = doc.defaultView;
  const ng = view?.angular || /** @type {any} */ (globalThis).angular;
  if (!ng) {
    throw new Error('angular is not present on this page; is it an AngularJS app?');
  }

  let root = doc.querySelector(appSelector);
  if (!root) {
    // Fall back to the widest plausible root before giving up.
    root = doc.querySelector('[data-ng-app]') || doc.body;
  }
  if (!root) throw new Error('could not locate a bootstrap root element');

  try {
    return ng.element(root).injector();
  } catch {
    // A child injector may still be reachable through body.
    try {
      return ng.element(doc.body).injector();
    } catch {
      throw new Error('no injector found; the app may not be bootstrapped yet');
    }
  }
}

/**
 * Get the AngularJS root scope for a document.
 *
 * @param {Document} doc
 * @param {string} [appSelector]
 * @returns {any} $rootScope
 */
export function getRootScope(doc, appSelector) {
  const injector = getInjector(doc, appSelector);
  const scope = injector.get('$rootScope');
  if (!scope) throw new Error('injector returned no $rootScope');
  return scope;
}

/**
 * Breadth-first walk over the scope tree.
 *
 * AngularJS links child scopes through `$$childHead` / `$$nextSibling`, so a
 * manual walk is both faster and more reliable than reaching for internals
 * such as `$$childScopeClass`.
 *
 * @param {any} rootScope
 * @param {(scope: any) => void} visit
 * @param {{ limit?: number }} [options] safety valve for pathological trees
 * @returns {number} how many scopes were visited
 */
export function walkScopes(rootScope, visit, options = {}) {
  const limit = options.limit ?? 20000;
  const queue = [rootScope];
  const seen = new Set();
  let visited = 0;
  let head = 0;

  while (head < queue.length && visited < limit) {
    const scope = queue[head];
    head += 1;
    if (!scope || seen.has(scope)) continue;
    seen.add(scope);
    visited += 1;

    try {
      visit(scope);
    } catch {
      // A single broken scope must not abort the whole traversal.
    }

    let child = scope.$$childHead;
    while (child) {
      queue.push(child);
      child = child.$$nextSibling;
    }
  }
  return visited;
}

/**
 * Collect every scope that owns one of the given property names.
 *
 * Duplicates are collapsed because several DOM nodes can hand back the same
 * controller scope.
 *
 * @param {any} rootScope
 * @param {string[]} propNames
 * @returns {Record<string, any[]>} map of property name to unique scopes
 */
export function collectScopes(rootScope, propNames) {
  /** @type {Record<string, Set<any>>} */
  const buckets = {};
  for (const name of propNames) buckets[name] = new Set();

  walkScopes(rootScope, (scope) => {
    for (const name of propNames) {
      if (scope[name]) buckets[name].add(scope);
    }
  });

  /** @type {Record<string, any[]>} */
  const out = {};
  for (const name of propNames) out[name] = [...buckets[name]];
  return out;
}

/**
 * Run a mutation inside `$apply` so watchers and grading fire.
 *
 * Direct assignment outside `$apply` updates the model but leaves the DOM and
 * any score watchers stale, which is why the naive version appears to "not
 * work". Wrapping in `$apply` is the whole trick.
 *
 * @param {any} scope
 * @param {() => void} mutate
 */
export function applyChange(scope, mutate) {
  if (typeof scope.$apply === 'function') {
    scope.$apply(mutate);
    return;
  }
  mutate();
  if (typeof scope.$digest === 'function') scope.$digest();
}

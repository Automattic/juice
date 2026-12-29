/**
 * Filters elements by selector like cheerio does. Besides CSS it knows
 * jQuery's positional pseudo-classes (`:first`, `:last`, `:eq()`,
 * `:nth()`, `:gt()`, `:lt()`, `:even`, `:odd`), which stylesheets
 * could always use with juice. Ported from cheerio-select:
 *
 * Copyright (c) Felix Böhm
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 * Redistributions of source code must retain the above copyright notice, this
 * list of conditions and the following disclaimer.
 *
 * Redistributions in binary form must reproduce the above copyright notice,
 * this list of conditions and the following disclaimer in the documentation
 * and/or other materials provided with the distribution.
 *
 * THIS IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
 * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
import { isTraversal, parse } from 'css-what';
import { _compileUnsafe as compileToken, prepareContext } from 'css-select';
import { isTag } from 'domhandler';
import * as DomUtils from 'domutils';

const adapter = { ...DomUtils, isTag };

/**
 * css-select tries every combination of ancestors or siblings for a long
 * chain of descendant combinators in `:is()` or `:not()`, or of `~`,
 * which takes minutes on a small document. A step is one node that
 * it looks at around an element. This many of them take about
 * 2 seconds for a document, far above what an email needs.
 */
const MAX_SELECTOR_STEPS = 100 * 1000 * 1000;

export class SelectorLimitError extends Error {}

/**
 * The adapter that css-select reads one document with. It counts
 * the steps and throws at the limit, which is the only way to
 * stop css-select while it is matching a selector.
 */
export function createAdapter(maxSteps = MAX_SELECTOR_STEPS) {
  let steps = 0;

  return {
    ...adapter,
    isTag(node) {
      if (++steps > maxSteps) {
        throw new SelectorLimitError('CSS selectors take more than ' + maxSteps + ' steps to match');
      }
      return isTag(node);
    }
  };
}

const filterNames = new Set(['first', 'last', 'eq', 'gt', 'nth', 'lt', 'even', 'odd']);
const UNIVERSAL_SELECTOR = { type: 'universal', namespace: null };
const SCOPE_PSEUDO = { type: 'pseudo', name: 'scope', data: null };

function isFilter(token) {
  if (token.type !== 'pseudo') {
    return false;
  }
  if (filterNames.has(token.name)) {
    return true;
  }
  // Only consider `:not` with embedded filters
  return token.name === 'not' && Array.isArray(token.data)
    && token.data.some((selector) => selector.some(isFilter));
}

// The number of elements a filter needs, e.g. a single one for `:first`.
function getLimit(filter, data, partLimit) {
  const num = data != null ? parseInt(data, 10) : NaN;
  switch (filter) {
    case 'first':
      return 1;
    case 'nth':
    case 'eq':
      return isFinite(num) ? (num >= 0 ? num + 1 : Infinity) : 0;
    case 'lt':
      return isFinite(num) ? (num >= 0 ? Math.min(num, partLimit) : Infinity) : 0;
    case 'gt':
      return isFinite(num) ? Infinity : 0;
    case 'odd':
      return 2 * partLimit;
    case 'even':
      return 2 * partLimit - 1;
    default:
      return Infinity;
  }
}

function filterByPosition(filter, elems, data, options) {
  const num = typeof data === 'string' ? parseInt(data, 10) : NaN;
  switch (filter) {
    case 'last':
      return elems.length > 0 ? [elems[elems.length - 1]] : elems;
    case 'nth':
    case 'eq':
      return isFinite(num) && Math.abs(num) < elems.length
        ? [num < 0 ? elems[elems.length + num] : elems[num]]
        : [];
    case 'gt':
      return isFinite(num) ? elems.slice(num + 1) : [];
    case 'even':
      return elems.filter((_, i) => i % 2 === 0);
    case 'odd':
      return elems.filter((_, i) => i % 2 === 1);
    case 'not': {
      const filtered = new Set(filterParsed(data, elems, options));
      return elems.filter((el) => !filtered.has(el));
    }
    // `:first` and `:lt()` are already done by the limit
    default:
      return elems;
  }
}

export function filter(selector, elements, options) {
  return filterParsed(parse(selector), elements, options);
}

function filterParsed(selector, elements, options) {
  if (elements.length === 0) {
    return [];
  }

  const plainSelectors = selector.filter((tokens) => !tokens.some(isFilter));
  const filteredSelectors = selector.filter((tokens) => tokens.some(isFilter));
  let found;

  if (plainSelectors.length) {
    const filtered = filterElements(elements, plainSelectors, options);
    if (filteredSelectors.length === 0) {
      return filtered;
    }
    if (filtered.length) {
      found = new Set(filtered);
    }
  }

  for (let i = 0; i < filteredSelectors.length && (!found || found.size !== elements.length); i++) {
    const filtered = filterBySelector(filteredSelectors[i], elements, options);
    if (filtered.length) {
      if (!found) {
        // Nothing found before the last selector: what it found is the result.
        if (i === filteredSelectors.length - 1) {
          return filtered;
        }
        found = new Set(filtered);
      } else {
        filtered.forEach((el) => found.add(el));
      }
    }
  }

  if (!found) {
    return [];
  }
  // Filter the elements to keep their order
  return found.size === elements.length ? elements : elements.filter((el) => found.has(el));
}

function filterBySelector(selector, elements, options) {
  if (selector.some(isTraversal)) {
    // Run the selector from the root, with the scope set to all of our nodes.
    selector.push(SCOPE_PSEUDO);
    return findFilterElements(
      options.root,
      selector,
      { ...options, context: elements, relativeSelector: false },
      true,
      elements.length
    );
  }
  // Without a traversal, filtering the set is enough.
  return findFilterElements(elements, selector, options, false, elements.length);
}

function findFilterElements(root, selector, options, queryForSelector, totalLimit) {
  const filterIndex = selector.findIndex(isFilter);
  const sub = selector.slice(0, filterIndex);
  const filter = selector[filterIndex];
  // At the end of the selector, the number of elements to retrieve is limited.
  const partLimit = selector.length - 1 === filterIndex ? totalLimit : Infinity;
  const limit = getLimit(filter.name, filter.data, partLimit);

  if (limit === 0) {
    return [];
  }

  let elems;
  if (sub.length === 0) {
    elems = (Array.isArray(root) ? root : DomUtils.getChildren(root)).filter(isTag);
  } else if (queryForSelector || sub.some(isTraversal)) {
    elems = findElements(root, [sub], options, limit);
  } else {
    elems = filterElements(root, [sub], options);
  }

  let result = filterByPosition(filter.name, elems.slice(0, limit), filter.data, options);

  if (result.length === 0 || selector.length === filterIndex + 1) {
    return result;
  }

  const remainingSelector = selector.slice(filterIndex + 1);
  const remainingHasTraversal = remainingSelector.some(isTraversal);

  if (remainingHasTraversal) {
    if (isTraversal(remainingSelector[0])) {
      const { type } = remainingSelector[0];
      if (type === 'sibling' || type === 'adjacent') {
        // A sibling traversal also needs to look at the siblings.
        result = prepareContext(result, adapter, true);
      }
      // Avoid a traversal-first selector error.
      remainingSelector.unshift(UNIVERSAL_SELECTOR);
    }

    options = {
      ...options,
      // Avoid absolutizing the selector
      relativeSelector: false,
      // Keeps traversals from matching elements outside of the considered tree
      rootFunc: (el) => result.includes(el),
    };
  } else if (options.rootFunc) {
    options = { ...options, rootFunc: undefined };
  }

  /**
   * Another filter is handled recursively, without querying again:
   * more elements only need to be looked for at a traversal.
   */
  if (remainingSelector.some(isFilter)) {
    return findFilterElements(result, remainingSelector, options, false, totalLimit);
  }
  return remainingHasTraversal
    ? findElements(result, [remainingSelector], options, totalLimit)
    : filterElements(result, [remainingSelector], options);
}

function findElements(root, selector, options, limit) {
  const query = compile(selector, options, root);
  const elems = prepareContext(root, adapter, query.shouldTestNextSiblings);
  return DomUtils.find((node) => isTag(node) && query(node), elems, true, limit);
}

function filterElements(elements, selector, options) {
  const els = (Array.isArray(elements) ? elements : [elements]).filter(isTag);
  return els.length === 0 ? els : els.filter(compile(selector, options));
}

const isDescendant = (token) => token.type === 'descendant';

/**
 * css-select 7 tries every combination of ancestors for a selector with
 * several descendant combinators, so `div div div ...` takes seconds
 * once it is 30 long. Such a selector is compiled in parts here,
 * split at each descendant combinator after the first, which
 * css-select reads in its own way after a `:scope`.
 */
function compile(selector, options, context) {
  if (!selector.some((tokens) => tokens.filter(isDescendant).length > 1)) {
    return compileToken(selector, options, context);
  }

  const queries = selector.map((tokens) => {
    const ends = tokens.flatMap((token, index) => (isDescendant(token) ? [index] : [])).slice(1);
    let start = 0;
    let first;
    let last;

    for (const end of [...ends, tokens.length]) {
      last = compileToken(
        [tokens.slice(start, end)],
        last ? { ...options, relativeSelector: false, rootFunc: hasAncestor(last) } : options,
        context
      );
      first ??= last;
      start = end + 1;
    }

    return { matches: last, shouldTestNextSiblings: first.shouldTestNextSiblings };
  });

  const query = (element) => queries.some(({ matches }) => matches(element));
  query.shouldTestNextSiblings = queries.some(({ shouldTestNextSiblings }) => shouldTestNextSiblings);
  return query;
}

/**
 * Tells if an ancestor of an element matches. Each element on the way
 * up remembers the answer for itself and its own ancestors, so
 * they are only tested once for all of their descendants.
 */
function hasAncestor(matches) {
  const known = new WeakMap();

  return (element) => {
    const visited = [];
    let found = false;

    for (let node = element.parent; node && isTag(node); node = node.parent) {
      const answer = known.get(node);
      if (answer !== undefined) {
        found = answer;
        break;
      }
      visited.push(node);
      if (matches(node)) {
        found = true;
        break;
      }
    }

    visited.forEach((node) => known.set(node, found));
    return found;
  };
}

import selectorParser from 'postcss-selector-parser';

const processor = selectorParser();

// Pseudo-elements that can also be written with a single colon.
const legacyPseudoElements = new Set([':before', ':after', ':first-letter', ':first-line']);

/**
 * CSS selector constructor.
 *
 * @param {String} selector text
 * @param {Boolean} styleAttribute true when the selector originates from a style="" attribute
 * @api public
 */

export default function Selector(text, styleAttribute) {
  this.text = text;
  this.spec = undefined;
  this.styleAttribute = styleAttribute || false;
}

/**
 * Get parsed selector AST (postcss-selector-parser Root).
 *
 * @api public
 */

Selector.prototype.parsed = function() {
  if (this.ast !== undefined) return this.ast;
  try {
    this.ast = processor.astSync(this.text);
  } catch (e) {
    this.ast = null;
  }
  return this.ast;
};

/**
 * Lazy specificity getter.
 *
 * Returns a 4-tuple [styleAttr, ids, classes/attrs/pseudo-classes,
 * types/pseudo-elements] matching the shape used by Property#compareFunc
 * and the consumer in lib/inline.js.
 *
 * @api public
 */

Selector.prototype.specificity = function() {
  if (this.spec) return this.spec;
  const root = this.parsed();
  const styleAttribute = this.styleAttribute;

  if (!root || root.nodes.length === 0) {
    this.spec = [styleAttribute ? 1 : 0, 0, 0, 0];
    return this.spec;
  }

  // juice has always computed specificity from the first comma-arm only
  // (slick's `parser(text)[0]`). postcss-selector-parser preserves the
  // same shape: root.nodes[0] is the first Selector.
  this.spec = computeSpecificity(root.nodes[0], styleAttribute);
  return this.spec;
};

function computeSpecificity(selectorNode, styleAttribute, from = 0) {
  const spec = [styleAttribute ? 1 : 0, 0, 0, 0];

  for (const node of selectorNode.nodes.slice(from)) {
    switch (node.type) {
      case 'id':
        spec[1]++;
        break;
      case 'class':
      case 'attribute':
        spec[2]++;
        break;
      case 'tag':
        if (node.value !== '*') spec[3]++;
        break;
      case 'pseudo': {
        // Per CSS Selectors Level 4:
        //   :where(...) contributes 0 to specificity
        //   :is(...), :has(...), :not(...) contribute max(spec(arg1), spec(arg2), ...)
        //   :nth-child(... of S), :nth-last-child(... of S) add max(spec(S)) to their own
        // Pseudo-elements count as a type (spec[3]++), other pseudo-classes as a class (spec[2]++).
        const name = node.value.toLowerCase();
        if (name === ':where') {
          // contributes 0
        } else if ((name === ':is' || name === ':has' || name === ':not') &&
                   node.nodes && node.nodes.length) {
          addMostSpecific(spec, node.nodes);
        } else if (name.startsWith('::') || legacyPseudoElements.has(name)) {
          spec[3]++;
        } else {
          spec[2]++;
          if ((name === ':nth-child' || name === ':nth-last-child') && node.nodes && node.nodes.length) {
            const keyword = node.nodes[0].nodes.findIndex((part) => part.type === 'tag' && part.value.toLowerCase() === 'of');
            if (keyword > -1) addMostSpecific(spec, node.nodes, keyword + 1);
          }
        }
        break;
      }
      // combinator, comment, nesting, root: no specificity contribution
    }
  }

  return spec;
}

// Adds the specificity of the most specific of these selectors to spec.
// The first one is read from its node at `from`, to skip `2n+1 of`.
function addMostSpecific(spec, selectors, from = 0) {
  let maxSpec = null;
  selectors.forEach((selector, i) => {
    const s = computeSpecificity(selector, false, i === 0 ? from : 0);
    if (!maxSpec || specCompare(s, maxSpec) > 0) maxSpec = s;
  });
  for (let i = 0; i < 4; i++) spec[i] += maxSpec[i];
}

// Compare two 4-tuple specificity vectors. Returns 1 if a > b, -1 if a < b, 0 equal.
// Inline to avoid an import cycle with utils.js (which already depends on selector.js).
function specCompare(a, b) {
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

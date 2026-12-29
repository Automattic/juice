import { decode } from 'entities';

import * as utils from './utils.js';
import * as numbers from './numbers.js';
import * as variables from './variables.js';
import { SelectorLimitError } from './select.js';

/**
 * Every rule is tested against every element and applied to each one it
 * matches, so many rules over many elements take quadratic time. These
 * bound the estimated element tests, about 2 seconds of them, and the
 * matches, about 1.5 seconds, far above what an email needs.
 */
const MAX_SELECTOR_TESTS = 40 * 1000 * 1000;
const MAX_MATCHES = 1000 * 1000;

/**
 * A rule's declarations are copied to every element that it matches, so
 * what is written grows with declarations times elements, even with
 * a single rule. These bound the declarations that are applied,
 * about a second and 300 MB of them, and the length of the
 * styles and the pseudo element text that are written.
 */
const MAX_DECLARATIONS = 1000 * 1000;
const MAX_INLINED_LENGTH = 64 * 1024 * 1024;

/**
 * A `background-image` that is one image: `url(a.png)`, quoted or not. The
 * URL is in the group of the form that matched. One with an escape in
 * it does not match, as the escape would have to be decoded first.
 */
const BACKGROUND_URL = /^url\(\s*(?:"([^"\\]+)"|'([^'\\]+)'|([^"'()\\\s]+))\s*\)$/i;

/**
 * A width or height that its attribute can hold too: a plain number of pixels
 * or, on table elements, of percent. An attribute is not read when it has
 * a sign, starts with a dot or is a function such as `calc()`, so one
 * is made from these two forms only. Pixels go in without the unit.
 */
const PIXELS = /^(\d+(?:\.\d+)?)px$/;
const PERCENTAGE = /^\d+(?:\.\d+)?%$/;

/**
 * Values of `content` that make no pseudo-element: `none`, `normal` and the
 * keywords that every property takes, which all come to `normal` here.
 */
const NO_PSEUDO_ELEMENT = /^(?:none|normal|initial|inherit|unset|revert|revert-layer)$/i;

/**
 * A query in a `media` attribute that is true on every screen: `all`, `screen`
 * or `only screen`. A style element with any other one only applies to some.
 */
const EVERY_SCREEN = /^\s*(?:all|(?:only\s+)?screen)\s*$/i;

export default function makeJuiceClient(juiceClient) {
  juiceClient.ignoredPseudos = [
    'hover', 'active', 'focus', 'visited', 'link',
    'first-letter', 'first-line', 'marker', 'selection', 'placeholder'
  ];
  juiceClient.widthElements = ['TABLE', 'TD', 'TH', 'IMG'];
  juiceClient.heightElements = ['TABLE', 'TD', 'TH', 'IMG'];
  juiceClient.tableElements = ['TABLE', 'TH', 'TR', 'TD', 'CAPTION', 'COLGROUP', 'COL', 'THEAD', 'TBODY', 'TFOOT'];
  juiceClient.nonVisualElements = ['HEAD', 'TITLE', 'BASE', 'LINK', 'STYLE', 'META', 'SCRIPT', 'NOSCRIPT'];
  juiceClient.styleToAttribute = {
    'background-color': 'bgcolor',
    'background-image': 'background',
    'text-align': 'align',
    'vertical-align': 'valign'
  };
  juiceClient.excludedProperties = [];

  juiceClient.juiceDocument = juiceDocument;
  juiceClient.inlineDocument = inlineDocument;

  /**
   * Throws before matching when rules would be tested against elements
   * more than MAX_SELECTOR_TESTS times. css-select tests :nth-* pseudos
   * against an element's siblings, and :has() against its subtree, or
   * with + or ~ the subtrees of all the siblings after it, so those
   * rules count as that many tests per element.
   */
  function checkSelectorTests($, rules, elements) {
    let maxSiblings = $.root()[0].children.length;
    let maxDepth = 0;
    const depths = new Map();
    elements.each(function() {
      const depth = (depths.get(this.parent) || 0) + 1;
      depths.set(this, depth);
      maxDepth = Math.max(maxDepth, depth);
      maxSiblings = Math.max(maxSiblings, this.children.length);
    });

    let tests = 0;
    rules.forEach(function(rule) {
      let perElement = 1;
      if (/:has\(/i.test(rule[0])) {
        perElement *= /[+~]/.test(rule[0]) ? elements.length : maxDepth;
      }
      if (/:nth-/i.test(rule[0])) {
        perElement *= maxSiblings;
      }
      tests += elements.length * perElement;
    });
    if (tests > MAX_SELECTOR_TESTS) {
      throw new Error('CSS rules would be tested against elements more than ' + MAX_SELECTOR_TESTS + ' times');
    }
  }

  function inlineDocument($, css, options) {
    options = utils.getDefaultOptions(options);
    const rules = utils.parseCSS(css);
    const editedElements = [];
    let styleAttributeName = 'style';
    let usesCounters = false;
    const inlinedSelectors = options.removeInlinedSelectors ? new Set() : null;

    if (options.styleAttributeName) {
      styleAttributeName = options.styleAttributeName;
    }

    function handleRule(rule) {
      let sel = rule[0];
      const style = rule[1];
      const selector = new utils.Selector(sel);
      const parsedRoot = selector.parsed();

      if (!parsedRoot || parsedRoot.nodes.length === 0) {
        return;
      }

      const firstSelector = parsedRoot.nodes[0];
      const pseudoElementType = getPseudoElementType(firstSelector);

      // skip rule if the selector has any pseudos which are ignored
      let hasIgnoredPseudo = false;
      firstSelector.walkPseudos((pseudo) => {
        const name = pseudo.value.replace(/^:+/, '');
        if (juiceClient.ignoredPseudos.indexOf(name) >= 0) {
          hasIgnoredPseudo = true;
        }
      });
      if (hasIgnoredPseudo) return;

      if (pseudoElementType) {
        const stripped = firstSelector.clone();
        stripped.walkPseudos((p) => {
          if (isPseudoElementNode(p)) p.remove();
        });
        sel = stripped.toString();
      }

      let els;
      try {
        els = elements.filter(sel);
      } catch (err) {
        if (err instanceof SelectorLimitError) {
          throw err;
        }
        // skip invalid selector
        return;
      }

      // Track if this selector matched any elements
      let matchedElements = false;

      els.each(function () {
        let el = this;

        if (++matches > MAX_MATCHES) {
          throw new Error('CSS rules match elements more than ' + MAX_MATCHES + ' times');
        }

        if (el.name && juiceClient.nonVisualElements.indexOf(el.name.toUpperCase()) >= 0) {
          return;
        }

        matchedElements = true;

        // per-element override of options.inlineDuplicateProperties via the
        // data-juice-duplicates attribute. Presence (or "true") enables
        // duplicates for this element; "false" disables them.
        let allowDuplicates = options.inlineDuplicateProperties;
        const duplicatesAttr = $(el).attr('data-juice-duplicates');
        if (duplicatesAttr !== undefined) {
          allowDuplicates = duplicatesAttr !== 'false';
        }

        // per-element override of options.preserveImportant via the
        // data-juice-important attribute. Presence (or "true") preserves
        // !important for this element; "false" strips it.
        let preserveImportant = options.preserveImportant;
        const importantAttr = $(el).attr('data-juice-important');
        if (importantAttr !== undefined) {
          preserveImportant = importantAttr !== 'false';
        }

        if (pseudoElementType) {
          const pseudoElPropName = 'pseudo' + pseudoElementType;
          let pseudoEl = el[pseudoElPropName];
          if (!pseudoEl) {
            pseudoEl = el[pseudoElPropName] = $('<span />').get(0);
            pseudoEl.pseudoElementType = pseudoElementType;
            pseudoEl.pseudoElementParent = el;
            el[pseudoElPropName] = pseudoEl;
          }
          el = pseudoEl;
        }

        if (!el.styleProps) {
          el.styleProps = {};
          el.preserveImportant = preserveImportant;

          // if the element has inline styles, fake selector with topmost specificity
          if ($(el).attr(styleAttributeName)) {
            const styleAttributeValue = $(el).attr(styleAttributeName);
            const cssStyleAttributeValue = options.decodeStyleAttributes
              ? decode(styleAttributeValue)
              : styleAttributeValue;
            const cssText = '* { ' + cssStyleAttributeValue + ' } ';
            let declarations;
            try {
              declarations = utils.parseCSS(cssText, { strict: true })[0][1];
            } catch (err) {
              // An attribute that isn't valid CSS (template tags between declarations,
              // encoded quotes, generated junk...) is kept as-is, like email clients
              // do. The inlined styles go in front of it, so its declarations still win.
              el.rawStyleAttribute = styleAttributeValue.trim();
            }
            if (declarations) {
              addProps(declarations, new utils.Selector('<style>', true));
            }
          }

          // store reference to an element we need to compile style="" attr for
          editedElements.push(el);
        }

        // go through the properties
        function addProps(style, selector) {
          for (let i = 0, l = style.length; i < l; i++) {
            if (style[i].type == 'property') {
              if (++declarations > MAX_DECLARATIONS) {
                throw new Error('CSS rules apply declarations to elements more than ' + MAX_DECLARATIONS + ' times');
              }

              const name = style[i].name;
              let value = style[i].value;

              if (/^counter-(reset|set|increment)$/.test(name) || (name === 'content' && /counter\s*\(/i.test(value))) {
                usesCounters = true;
              }

              const important = value.match(/!important$/) !== null;
              if (important && !preserveImportant) value = removeImportant(value);
              // adds line number and column number for the properties as "additionalPriority" to the
              // properties because in CSS the position directly affect the priority.
              const additionalPriority = [style[i].position.start.line, style[i].position.start.col];
              const prop = new utils.Property(name, value, selector, important ? 2 : 0, additionalPriority);
              const existing = el.styleProps[name];

              // if property name is not in the excluded properties array
              if (juiceClient.excludedProperties.indexOf(name) < 0) {
                if (allowDuplicates) {
                  // When allowing duplicates, we need to track all properties
                  if (existing) {
                    // Check if this is from the same selector as the existing property
                    // The first property of a chain keeps its last one in lastProp,
                    // so appending doesn't walk the chain once per matched rule.
                    if (existing.selector === selector) {
                      // Same selector: prepend to maintain declaration order (since we're building the chain in reverse)
                      prop.nextProp = existing;
                      prop.lastProp = existing.lastProp || existing;
                      el.styleProps[name] = prop;
                    } else {
                      // Different selector: append to end of chain to maintain specificity order
                      (existing.lastProp || existing).nextProp = prop;
                      existing.lastProp = prop;
                    }
                  } else {
                    el.styleProps[name] = prop;
                  }
                } else if (existing && existing.compare(prop) === prop || !existing) {
                  // deleting a property let us change the order (move it to the end in the setStyleAttrs loop)
                  if (existing && existing.selector !== selector) {
                    delete el.styleProps[name];
                  } else if (existing) {
                    // make "prop" a special composed property.
                    prop.nextProp = existing;
                  }

                  el.styleProps[name] = prop;
                }
              }
            }
          }
        }

        addProps(style, selector);
      });

      // If the selector matched elements and we're tracking inlined selectors, add it to the set
      if (matchedElements && inlinedSelectors) {
        inlinedSelectors.add(rule[0]);
      }
    }

    function countInlined(text) {
      if ((inlinedLength += text.length) > MAX_INLINED_LENGTH) {
        throw new Error('Inlined styles are longer than ' + MAX_INLINED_LENGTH + ' characters');
      }
      return text;
    }

    function setStyleAttrs(el) {
      const props = [];
      // Here we loop each property and make sure to "expand"
      // linked "nextProp" properties happening when the same property
      // is declared multiple times in the same selector.
      Object.keys(el.styleProps).forEach(function (key) {
        let np = el.styleProps[key];
        while (typeof np !== 'undefined') {
          props.push(np);
          np = np.nextProp;
        }
      });
      // sort properties by their originating selector's specificity so that
      // props like "padding" and "padding-bottom" are resolved as expected.
      props.sort(function (a, b) {
        return a.compareFunc(b);
      });

      let string = props
        .filter(function (prop) {
          // don't add css variables if we're resolving their values
          if (options.resolveCSSVariables && (prop.prop.indexOf('--') === 0)) {
            return false;
          }

          // Content becomes the innerHTML of pseudo elements, not used as a
          // style property
          return (prop.prop !== 'content');
        })
        .map(function (prop) {
          if (options.resolveCSSVariables) {
            prop.value = variables.replaceVariables(el, prop.value);
          }
          return countInlined(prop.prop + ': ' + singleQuoteStrings(prop.value) + ';');
        })
        .join(' ');
      if (string && el.rawStyleAttribute) {
        string += ' ' + el.rawStyleAttribute;
      }
      if (string) {
        $(el).attr(styleAttributeName, string);
      }
    }

    // Counters depend on document order and scope: a counter-reset applies to the
    // element, its descendants and its following siblings. So they're resolved in
    // one pass over the document after all rules are applied, following CSS Lists 3.
    // ::before and ::after count as the element's first and last child.
    function resolveCounters($) {
      let previous = [];

      const parentOf = (node) => node.pseudoElementParent || node.parent;

      const winningValue = (node, name) => {
        let prop = node.styleProps && node.styleProps[name];
        let winner = prop;
        while (prop) {
          winner = prop.compare(winner);
          prop = prop.nextProp;
        }
        return winner ? removeImportant(winner.value) : null;
      };

      // "a 2 b" -> [['a', 2], ['b', defaultAmount]]
      const counterList = (value, defaultAmount) => {
        const tokens = value.trim().split(/\s+/);
        const list = [];
        for (let i = 0; i < tokens.length; i++) {
          if (tokens[i] === 'none') continue;
          const amount = parseInt(tokens[i + 1], 10);
          list.push([tokens[i], isNaN(amount) ? defaultAmount : amount]);
          if (!isNaN(amount)) i++;
        }
        return list;
      };

      const innermost = (counters, name) => {
        for (let i = counters.length - 1; i >= 0; i--) {
          if (counters[i].name === name) return counters[i];
        }
        return null;
      };

      const instantiate = (node, counters, name, value) => {
        const last = innermost(counters, name);
        if (last && (last.origin === node || parentOf(last.origin) === parentOf(node))) {
          counters.splice(counters.lastIndexOf(last), 1);
        }
        const counter = { name, origin: node, value };
        counters.push(counter);
        return counter;
      };

      const visit = (node, parentCounters, siblingCounters) => {
        const counters = parentCounters.map((c) => Object.assign({}, c));
        siblingCounters.forEach((c) => {
          if (!counters.some((d) => d.name === c.name)) {
            counters.push(Object.assign({}, c));
          }
        });
        previous.forEach((c) => {
          const own = counters.find((d) => d.name === c.name && d.origin === c.origin);
          if (own) own.value = c.value;
        });

        const reset = winningValue(node, 'counter-reset');
        if (reset) {
          counterList(reset, 0).forEach(([name, value]) => instantiate(node, counters, name, value));
        }
        const increment = winningValue(node, 'counter-increment');
        if (increment) {
          counterList(increment, 1).forEach(([name, amount]) => {
            (innermost(counters, name) || instantiate(node, counters, name, 0)).value += amount;
          });
        }
        const set = winningValue(node, 'counter-set');
        if (set) {
          counterList(set, 0).forEach(([name, value]) => {
            (innermost(counters, name) || instantiate(node, counters, name, 0)).value = value;
          });
        }

        node.counters = counters;
        previous = counters;

        const children = [node.pseudobefore]
          .concat((node.children || []).filter((child) => child.type === 'tag' || child.type === 'script' || child.type === 'style'))
          .concat(node.pseudoafter)
          .filter(Boolean);
        let siblings = [];
        children.forEach((child) => {
          siblings = visit(child, counters, siblings);
        });
        return counters;
      };

      let siblings = [];
      $.root().get(0).children
        .filter((child) => child.type === 'tag')
        .forEach((child) => {
          siblings = visit(child, [], siblings);
        });
    }

    function inlinePseudoElements(el, writesRawText) {
      if (el.pseudoElementType && el.styleProps.content) {
        const parsed = parseContent(el);
        // its content makes no pseudo-element
        if (parsed === null) { return; }
        countInlined(parsed.img ?? parsed);
        if (parsed.img) {
          el.name = 'img';
          $(el).attr('src', parsed.img);
        } else {
          $(el).text(writesRawText ? parsed.replace(/</g, '&lt;').replace(/>/g, '&gt;') : parsed);
        }
        const parent = el.pseudoElementParent;
        if (el.pseudoElementType === 'before') {
          $(parent).prepend(el);
        } else {
          $(parent).append(el);
        }
      }
    }

    function setDimensionAttrs(el, dimension) {
      if (!el.name) { return; }
      const elName = el.name.toUpperCase();
      if (juiceClient[dimension + 'Elements'].indexOf(elName) > -1) {
        for (const i in el.styleProps) {
          if (el.styleProps[i].prop === dimension) {
            let value = el.styleProps[i].value;
            if (el.preserveImportant) {
              value = removeImportant(value);
            }
            const pixels = PIXELS.exec(value);
            if (pixels || value === 'auto') {
              $(el).attr(dimension, pixels ? pixels[1] : value);
              return;
            }
            if (juiceClient.tableElements.indexOf(elName) > -1 && PERCENTAGE.test(value)) {
              $(el).attr(dimension, value);
              return;
            }
          }
        }
      }
    }

    /**
     * The `background` attribute takes one URL and nothing else. A keyword,
     * a gradient or a list of images in it would be requested as a
     * file, so only a value that is a single image has a URL.
     */
    function extractBackgroundUrl(value) {
      const url = BACKGROUND_URL.exec(value);
      return url && (url[1] || url[2] || url[3]);
    }

    function setAttributesOnTableElements(el) {
      if (!el.name) { return; }
      const elName = el.name.toUpperCase();
      const styleProps = Object.keys(juiceClient.styleToAttribute);

      if (juiceClient.tableElements.indexOf(elName) > -1) {
        for (const i in el.styleProps) {
          if (styleProps.indexOf(el.styleProps[i].prop) > -1) {
            const prop = juiceClient.styleToAttribute[el.styleProps[i].prop];
            let value = el.styleProps[i].value;
            if (el.preserveImportant) {
              value = removeImportant(value);
            }
            if (prop === 'background') {
              value = extractBackgroundUrl(value);
              if (!value) {
                continue;
              }
            }
            if (/(linear|radial)-gradient\(/i.test(value)) {
              continue;
            }
            $(el).attr(prop, value);
          }
        }
      }
    }

    const elements = utils.documentElements($);
    checkSelectorTests($, rules, elements);
    let matches = 0;
    let declarations = 0;
    let inlinedLength = 0;
    rules.forEach(handleRule);

    // Elements no stylesheet rule matched still need their style attribute
    // parsed when it uses or defines a variable, so var() can resolve.
    if (options.resolveCSSVariables) {
      handleRule([`[${styleAttributeName}*="--"]`, []]);
    }

    // data-juice-duplicates is a juice control attribute; strip it from output.
    elements.filter('[data-juice-duplicates]').removeAttr('data-juice-duplicates');

    // data-juice-important is a juice control attribute; strip it from output.
    elements.filter('[data-juice-important]').removeAttr('data-juice-important');

    editedElements.forEach(setStyleAttrs);

    if (options.inlinePseudoElements) {
      if (usesCounters) {
        resolveCounters($);
      }
      // With decodeEntities off (juice's own parser setup), .text() is
      // serialized unescaped, so markup in `content` must be escaped here.
      const writesRawText = $('<i/>').text('<').html() === '<';
      editedElements.forEach((el) => inlinePseudoElements(el, writesRawText));
    }

    if (options.applyWidthAttributes) {
      editedElements.forEach(function(el) {
        setDimensionAttrs(el, 'width');
      });
    }

    if (options.applyHeightAttributes) {
      editedElements.forEach(function(el) {
        setDimensionAttrs(el, 'height');
      });
    }

    if (options.applyAttributesTableElements) {
      editedElements.forEach(setAttributesOnTableElements);
    }

    if (options.insertPreservedExtraCss && options.extraCss) {
      const preserve = (variables) => utils.getPreservedText(options.extraCss, {
        mediaQueries: options.preserveMediaQueries,
        containerQueries: options.preserveContainerQueries,
        layers: options.preserveLayers,
        fontFaces: options.preserveFontFaces,
        keyFrames: options.preserveKeyFrames,
        preservedSelectors: options.preservedSelectors,
        variables
      });
      let preservedText = preserve();
      const variables = preservedText && options.resolveCSSVariables
        ? utils.getUsedVariables(preservedText, options.extraCss)
        : new Set();
      if (variables.size > 0) {
        preservedText = preserve(variables);
      }
      if (preservedText) {
        let $appendTo = null;
        if (options.insertPreservedExtraCss !== true) {
          $appendTo = utils.documentElements($).filter(options.insertPreservedExtraCss);
        } else {
          $appendTo = utils.documentElements($).filter('head');
          if (!$appendTo.length) { $appendTo = utils.documentElements($).filter('body'); }
          if (!$appendTo.length) { $appendTo = $.root(); }
        }

        $appendTo.first().append('<style>' + preservedText + '</style>');
      }
    }

    return inlinedSelectors;
  }

  // A string with a single quote in it keeps its double quotes, which are
  // written as &quot; in the attribute.
  function singleQuoteStrings(value) {
    return value.replace(/\\.|'(?:[^'\\]|\\.)*'|"((?:[^"\\]|\\.)*)"/gs, (string, text) => (
      text === undefined || text.includes('\'') ? string : '\'' + text + '\''
    ));
  }

  /**
   * A regex for this, `/\s*!important$/`, would start again at every space
   * of a run of them, which is quadratic time for a long run in a value.
   */
  function removeImportant(value) {
    return value.endsWith('!important') ? value.slice(0, -'!important'.length).trimEnd() : value;
  }

  function applyCounterStyle(counter, style) {
    // Roman numerals only cover 1-3999: like browsers, fall back to decimal
    // outside that range, which also keeps huge counters from building
    // strings with one "M" per thousand.
    if ((style === 'lower-roman' || style === 'upper-roman') && !(counter >= 1 && counter <= 3999)) {
      return counter.toString();
    }

    switch (style) {
      case 'lower-roman':
        return numbers.romanize(counter).toLowerCase();
      case 'upper-roman':
        return numbers.romanize(counter);
      case 'lower-latin':
      case 'lower-alpha':
        return numbers.alphanumeric(counter).toLowerCase();
      case 'upper-latin':
      case 'upper-alpha':
        return numbers.alphanumeric(counter);
      // TODO support more counter styles
      default:
        return counter.toString();
    }
  }

  /**
   * Matches `name(args)` in text, with the arguments split at the first
   * comma when asked to, without the backtracking regular expressions
   * this replaces: `[_, args]` or `[_, first, ',' + rest, rest]`.
   */
  function matchFunction(text, name, splitArgs) {
    const open = new RegExp(name + '\\s*\\(', 'i').exec(text);
    if (!open) {
      return null;
    }
    const start = open.index + open[0].length;
    const end = text.indexOf(')', start);
    if (end === -1) {
      return null;
    }
    const args = text.slice(start, end);
    const comma = splitArgs ? args.indexOf(',') : -1;
    if (comma === -1) {
      return [open[0], args.trim()];
    }
    return [open[0], args.slice(0, comma).trim(), args.slice(comma), args.slice(comma + 1).trim()];
  }

  function parseContent(el) {
    const content = variables.replaceVariables(el, el.styleProps.content.value);
    const trimmed = content.trim();

    if (NO_PSEUDO_ELEMENT.test(trimmed)) {
      return null;
    }

    const urlOpen = /^url\s*\(/i.exec(trimmed);
    if (urlOpen && trimmed.endsWith(')')) {
      const url = trimmed.slice(urlOpen[0].length, -1).trim().replace(/^['"]|['"]$/g, '');
      return { img: url };
    }

    const parsed = [];

    const tokens = content.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|(?:[^'"\\]|\\.)+/gs) || [];
    for (let i = 0; i < tokens.length; i++) {
      if (/^['"]/.test(tokens[i])) {
        parsed.push(unescapeString(tokens[i].slice(1, -1)));
        continue;
      }

      // spaces between strings aren't part of the text
      if (!tokens[i].trim()) continue;

      // a variable without a value or a fallback makes the whole declaration invalid
      if (matchFunction(tokens[i], 'var', false)) return null;

      const counterMatch = matchFunction(tokens[i], 'counter', true);
      if (counterMatch) {
        const counter = (el.counters || []).filter((c) => c.name === counterMatch[1]).pop();
        parsed.push(applyCounterStyle(counter ? counter.value : 0, counterMatch[3]));
        continue;
      }

      const attrMatch = matchFunction(tokens[i], 'attr', false);
      if (attrMatch) {
        const attr = attrMatch[1];
        parsed.push(el.pseudoElementParent
          ? el.pseudoElementParent.attribs[attr]
          : el.attribs[attr]
        );
        continue;
      }

      parsed.push(tokens[i]);
    }

    return parsed.join('');
  }

  // Replaces the escapes of a CSS string: \2022, \" or a line continuation.
  function unescapeString(text) {
    return text.replace(/\\(?:([\da-f]{1,6})(?:\r\n|\s)?|\r\n|\n|(.))/gi, (_, hex, char = '') => {
      if (!hex) return char;
      const code = parseInt(hex, 16);
      return code === 0 || code > 0x10ffff ? '\ufffd' : String.fromCodePoint(code);
    });
  }

  // Return "before" or "after" if the given selector has a pseudo-element
  // (e.g., a::after, a:before). Walks all pseudos rather than just the last
  // compound — by CSS spec pseudo-elements only appear terminally, so this
  // matches the prior "look at last compound's pseudos" behaviour for any
  // well-formed selector.
  function getPseudoElementType(selectorNode) {
    let found;
    selectorNode.walkPseudos((p) => {
      if (!found && isPseudoElementNode(p)) {
        found = p.value.replace(/^:+/, '');
      }
    });
    return found;
  }

  function isPseudoElementNode(pseudo) {
    const name = pseudo.value;
    return name === ':before' || name === '::before' || name === ':after' || name === '::after';
  }

  function juiceDocument($, options) {
    options = utils.getDefaultOptions(options);

    // Track data-embed style elements before getStylesData removes the attribute
    const embedStyleElements = new Set();
    if ((options.removeInlinedSelectors && !options.removeStyleTags) || options.addImportantToPseudoClasses) {
      utils.documentElements($).filter('style[data-embed]').each(function() {
        embedStyleElements.add(this);
      });
    }

    let css = extractCssFromDocument($, options);
    css += '\n' + options.extraCss;

    const inlinedSelectors = inlineDocument($, css, options);

    // If removeInlinedSelectors is enabled, update style tags to remove inlined rules
    if (inlinedSelectors && !options.removeStyleTags) {
      updateStyleTags($, inlinedSelectors, options, embedStyleElements);
    }

    if (options.addImportantToPseudoClasses) {
      addImportantToStyleTags($, embedStyleElements);
    }

    return $;
  }

  // Pseudo-elements aren't overridden by the element's inline styles, so they
  // don't need !important (and ignoredPseudos includes some of them).
  const pseudoElements = ['before', 'after', 'first-letter', 'first-line', 'marker', 'selection', 'placeholder'];

  function addImportantToStyleTags($, embedStyleElements) {
    const pseudoClasses = juiceClient.ignoredPseudos.filter((name) => pseudoElements.indexOf(name) === -1);
    if (pseudoClasses.length === 0) {
      return;
    }
    utils.documentElements($).filter('style').each(function() {
      const content = embedStyleElements.has(this) ? null : getStyleContent(this);
      if (content) {
        content.set(utils.addImportantToPseudoClasses(content.css, pseudoClasses));
      }
    });
  }

  // The CSS of a <style> is usually a single text node. In XML mode it can
  // also be a CDATA section, optionally wrapped in CSS comments so that HTML
  // parsers skip the markers: /*<![CDATA[*/ ... /*]]>*/
  function getStyleContent(styleElement) {
    const nodes = styleElement.childNodes;
    if (nodes.length === 1 && nodes[0].type === 'text') {
      const textNode = nodes[0];
      return { css: textNode.data, set: (css) => { textNode.data = css; } };
    }

    const cdata = nodes.filter((node) => node.type === 'cdata');
    const onlyMarkersAround = nodes.every((node) => node.type === 'cdata'
      || (node.type === 'text' && ['', '/*', '*/'].includes(node.data.trim())));
    if (cdata.length !== 1 || !onlyMarkersAround || cdata[0].childNodes.length !== 1) {
      return null;
    }

    const textNode = cdata[0].childNodes[0];
    const commented = /^\s*\*\//.test(textNode.data) && /\/\*\s*$/.test(textNode.data);
    return {
      css: commented ? textNode.data.replace(/^\s*\*\//, '').replace(/\/\*\s*$/, '') : textNode.data,
      set: (css) => { textNode.data = commented ? '*/' + css + '/*' : css; },
    };
  }

  function updateStyleTags($, inlinedSelectors, options, embedStyleElements) {
    const stylesList = utils.documentElements($).filter('style');
    stylesList.each(function() {
      const styleElement = this;
      const content = getStyleContent(styleElement);

      if (!content) {
        return;
      }

      // Skip data-embed style elements (attribute may have been removed by getStylesData)
      if (embedStyleElements && embedStyleElements.has(styleElement)) {
        return;
      }

      // Nothing was inlined from these
      if (!appliesToAllScreens($(styleElement).attr('media'))) {
        return;
      }

      const remainingCss = utils.removeInlinedSelectorsFromCSS(
        content.css,
        inlinedSelectors,
        options,
        juiceClient.ignoredPseudos
      );

      if (remainingCss && remainingCss.trim()) {
        content.set(remainingCss);
      } else {
        $(styleElement).remove();
      }
    });
  }

  function appliesToAllScreens(media) {
    return !media || !media.trim() || media.split(',').some((query) => EVERY_SCREEN.test(query));
  }

  function getPreservedStyles(css, options, variables) {
    return utils.getPreservedText(css, {
      mediaQueries: options.preserveMediaQueries,
      containerQueries: options.preserveContainerQueries,
      layers: options.preserveLayers,
      fontFaces: options.preserveFontFaces,
      keyFrames: options.preserveKeyFrames,
      pseudos: options.preservePseudos,
      preservedSelectors: options.preservedSelectors,
      variables
    }, juiceClient.ignoredPseudos);
  }

  function getStylesData($, options) {
    const results = [];
    const inlined = [];
    let preservedCss = '';
    const stylesList = utils.documentElements($).filter('style');
    stylesList.each(function() {
      const styleElement = this;
      const content = getStyleContent(styleElement);
      if (!content) {
        if (options.removeStyleTags) {
          $(styleElement).remove();
        }
        return;
      }
      // Like @media rules, these styles only apply in some situations, so they can't be inlined
      if ($(styleElement).attr('data-embed') === undefined && !appliesToAllScreens($(styleElement).attr('media'))) {
        if (options.removeStyleTags && !options.preserveMediaQueries) {
          $(styleElement).remove();
        } else {
          preservedCss += content.css + '\n';
        }
        return;
      }
      if (options.applyStyleTags && $(styleElement).attr('data-embed') === undefined) {
        results.push(content.css);
      }
      if (options.removeStyleTags && $(styleElement).attr('data-embed') === undefined) {
        const preservedText = getPreservedStyles(content.css, options);
        inlined.push({ styleElement, content, css: content.css, preservedText });
        preservedCss += (preservedText || '') + '\n';
      } else {
        preservedCss += content.css + '\n';
      }
      $(styleElement).removeAttr('data-embed');
    });

    const variables = options.resolveCSSVariables && inlined.length > 0
      ? utils.getUsedVariables(preservedCss, inlined.map((style) => style.css).join('\n'))
      : new Set();

    inlined.forEach(function({ styleElement, content, css, preservedText }) {
      if (variables.size > 0) {
        preservedText = getPreservedStyles(css, options, variables);
      }
      if (preservedText) {
        content.set(preservedText);
      } else {
        $(styleElement).remove();
      }
    });
    return results;
  }

  function extractCssFromDocument($, options) {
    const results = getStylesData($, options);
    const css = results.join('\n');
    return css;
  }

  return juiceClient;
}

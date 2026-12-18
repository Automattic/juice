/**
 * Module dependencies.
 */
import { load } from 'cheerio/slim';
import { documentElements, htmlTypeError } from './utils.js';

// In XML mode <style> isn't raw text, so a `<` in CSS (a comment, or a range
// media query like `(width<600px)`) would be parsed as a tag. That CSS is set
// aside before parsing and put back into the parsed <style> elements after.
const styleTokenRe = /^JUICE_STYLE_(\d+)_$/;

const setAsideStyles = function(html, styles) {
  const startRe = /<style\b/gi;
  const closeRe = /<\/style>/gi;
  let result = '';
  let last = 0;
  let start;
  while ((start = startRe.exec(html))) {
    const cssStart = html.indexOf('>', startRe.lastIndex) + 1;
    closeRe.lastIndex = cssStart;
    const close = cssStart && closeRe.exec(html);
    // With no end after this start tag, there is none after any later one
    // either, so stop instead of scanning to the end once per start tag.
    if (!close) {
      break;
    }
    const css = html.slice(cssStart, close.index);
    if (css.indexOf('<') > -1 && css.indexOf('<![CDATA[') === -1) {
      styles.push(css);
      result += html.slice(last, cssStart) + 'JUICE_STYLE_' + (styles.length - 1) + '_';
      last = close.index;
    }
    startRe.lastIndex = closeRe.lastIndex;
  }
  return result + html.slice(last);
};

const restoreStyles = function($, styles) {
  documentElements($).filter('style').each(function() {
    const node = this.children[0];
    const token = this.children.length === 1 && node.type === 'text' && styleTokenRe.exec(node.data);
    if (token) {
      node.data = styles[token[1]];
    }
  });
};

const cheerioLoad = function(html, options, encodeEntities) {
  const { xmlMode, ...rest } = options;
  options = Object.assign({ xml: { decodeEntities: false, xmlMode } }, rest);
  html = encodeEntities(html);
  if (!xmlMode) {
    return load(html, options);
  }

  const styles = [];
  const $ = load(setAsideStyles(html, styles), options);
  restoreStyles($, styles);
  return $;
};

// Elements whose text browsers don't parse as markup.
const rawTextElements = new Set([
  'iframe', 'noembed', 'noframes', 'noscript', 'plaintext', 'script', 'style', 'textarea', 'title', 'xmp'
]);

const textContext = function(node) {
  if (node.type === 'text') {
    return node.parent && rawTextElements.has(node.parent.name) ? 'raw' : 'text';
  }
  return node.type;
};

const forEachNode = function(nodes, fn) {
  nodes.forEach(function(node) {
    fn(node);
    if (node.children) {
      forEachNode(node.children, fn);
    }
  });
};

const createEntityConverters = function () {
  /**
   * Tokens carry a random id, so markup can't forge one that restores
   * a code block somewhere it wasn't written. The id is lowercase hex
   * because tokens in attribute names come back lowercased.
   */
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), function(byte) {
    return byte.toString(16).padStart(2, '0');
  }).join('');
  const tokenPrefix = 'JUICE_CODE_BLOCK_' + id + '_';
  const tokenRe = new RegExp(tokenPrefix + '(\\d+)_', 'gi');
  const quotedAttrRe = new RegExp('="JUICE_ATTR_' + id + '_(\\d+)_"', 'g');
  const codeBlockLookup = [];
  const capturedIn = [];
  const singleQuotedValues = [];

  const encodeCodeBlocks = function(html) {
    const blocks = juiceCheerio.codeBlocks;
    Object.keys(blocks).forEach(function(key) {
      const startRe = new RegExp(blocks[key].start, 'g');
      const endRe = new RegExp(blocks[key].end, 'g');
      let result = '';
      let last = 0;
      let start;
      while ((start = startRe.exec(html))) {
        endRe.lastIndex = startRe.lastIndex;
        // With no end marker after this start, there is none after any later
        // start either, so stop instead of scanning to the end once per start.
        if (!endRe.exec(html)) {
          break;
        }
        // Blocks of an earlier kind inside this one go back into it, so no
        // block holds a token that could be restored where it lands.
        codeBlockLookup.push(html.slice(start.index, endRe.lastIndex).replace(tokenRe, function(match, index) {
          return codeBlockLookup[index];
        }));
        result += html.slice(last, start.index) + tokenPrefix + (codeBlockLookup.length - 1) + '_';
        last = startRe.lastIndex = endRe.lastIndex;
      }
      html = result + html.slice(last);
    });
    return html;
  };

  const blocksIn = function(value) {
    return Array.from(value.matchAll(tokenRe), function(match) {
      return codeBlockLookup[match[1]];
    });
  };

  // Notes the kind of text each code block was written in, as parsed.
  const recordContexts = function($) {
    if (!codeBlockLookup.length) {
      return;
    }
    forEachNode($.root().toArray(), function(node) {
      if (typeof node.data === 'string') {
        for (const match of node.data.matchAll(tokenRe)) {
          capturedIn[match[1]] = textContext(node);
        }
      }
    });
  };

  /**
   * Code blocks go back verbatim, but only where they can't change how the
   * markup around them parses. In text, comments and raw text elements, a
   * block juice moved from elsewhere, e.g. with `content: attr(title)`, is
   * escaped. An attribute value is single-quoted when one of its blocks
   * has a double quote, and blocks that have both kinds of quote are
   * left to the serializer, which escapes double quotes.
   */
  const secureCodeBlocks = function($) {
    if (!codeBlockLookup.length) {
      return;
    }
    forEachNode($.root().toArray(), function(node) {
      if (typeof node.data === 'string') {
        const context = textContext(node);
        node.data = node.data.replace(tokenRe, function(match, index) {
          return capturedIn[index] === context
            ? match
            : codeBlockLookup[index].replace(/</g, '&lt;').replace(/>/g, '&gt;');
        });
      }
      Object.keys(node.attribs || {}).forEach(function(name) {
        const value = node.attribs[name];
        const blocks = blocksIn(value);
        if (!blocks.some((block) => block.includes('"'))) {
          return;
        }
        if (blocks.some((block) => block.includes('\''))) {
          node.attribs[name] = value.replace(tokenRe, (match, index) => codeBlockLookup[index]);
          return;
        }
        singleQuotedValues.push(value.replace(/'/g, '&#39;'));
        node.attribs[name] = 'JUICE_ATTR_' + id + '_' + (singleQuotedValues.length - 1) + '_';
      });
    });
  };

  const decodeCodeBlocks = function(html) {
    return html
      .replace(quotedAttrRe, (match, index) => '=\'' + singleQuotedValues[index] + '\'')
      .replace(new RegExp(tokenRe.source + '(="")?', 'gi'), function(match, index) {
        return codeBlockLookup[index] ?? match;
      });
  };

  return {
    encodeEntities: encodeCodeBlocks,
    recordContexts,
    secureCodeBlocks,
    decodeEntities: decodeCodeBlocks,
  };
};

/**
 * Parses the input, calls the callback on the parsed DOM, and generates the output
 *
 * @param {String} html input html to be processed
 * @param {Object} options for the parser
 * @param {Function} callback to be invoked on the DOM
 * @param {Array} callbackExtraArguments to be passed to the callback
 * @return {String} resulting html
 */
function juiceCheerio(html, options, callback, callbackExtraArguments) {
  const typeError = htmlTypeError(html);
  if (typeError) {
    throw typeError;
  }

  const entityConverters = createEntityConverters();

  const $ = cheerioLoad(html, options, entityConverters.encodeEntities);
  entityConverters.recordContexts($);
  const args = [$];
  args.push.apply(args, callbackExtraArguments);
  const doc = callback.apply(undefined, args) || $;
  entityConverters.secureCodeBlocks(doc);

  if (options && options.xmlMode) {
    return entityConverters.decodeEntities(doc.xml());
  }
  return entityConverters.decodeEntities(doc.html());
}

juiceCheerio.codeBlocks = {
  EJS: { start: '<%', end: '%>' },
  HBS: { start: '{{', end: '}}' },
  FTL: { start: '<#', end: '>' },
  FTL_CLOSE: { start: '</#', end: '>' },
  FTL_MACRO: { start: '<@', end: '>' },
  FTL_MACRO_CLOSE: { start: '</@', end: '>' }
};

export default juiceCheerio;

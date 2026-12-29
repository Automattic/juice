/**
 * Module dependencies.
 */
import { JuiceTokenizer, load } from './dom.js';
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
  const { xmlMode } = options;
  options = { decodeEntities: false, xmlMode };
  html = encodeEntities(html, xmlMode);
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

const ignore = function() {};
const quiet = new Proxy({}, { get: () => ignore });

// A tokenizer like the one that the parser reads markup with.
const createTokenizer = function(xmlMode) {
  return new JuiceTokenizer({ xmlMode, decodeEntities: false }, quiet);
};

/**
 * The tokenizer states that matter for code blocks. Each is read off
 * a tokenizer that was given a sample, so the numbers htmlparser2
 * uses for its states don't have to be known here.
 */
const stateAfter = function(html) {
  const tokenizer = createTokenizer(false);
  tokenizer.write(html);
  return tokenizer.state;
};

const textState = stateAfter('');
const quotedStates = new Map([[stateAfter('<a b="'), '"'], [stateAfter('<a b=\''), '\'']]);
// A value without quotes, which text of somebody else can be in too.
const unquotedStates = new Set(['<a b=', '<a b=c'].map(stateAfter));
// Raw text, comments and the like, which only their own end marker ends.
const enclosedStates = new Set(['<style>', '<!--', '<!a', '<?', '</!'].map(stateAfter));

const inTag = function(state) {
  return state !== textState && !quotedStates.has(state) && !enclosedStates.has(state);
};

/**
 * Follows the markup like the parser will read it, with a token in place
 * of each code block, and tells if the next block can be set aside too.
 * A block that starts in an attribute value and ends after it hides
 * the closing quote, so text that comes later ends up outside of
 * its own attribute, as markup. The same goes for a block that
 * starts in text and ends in a value, a comment or a style.
 */
const createMarkupReader = function(html, xmlMode) {
  const main = createTokenizer(xmlMode);
  let read = 0;
  let fed = 0;
  /**
   * Text that is not set aside is read again for each start marker
   * in it, so there is a limit to how much is read ahead in all.
   */
  let work = html.length * 8;

  /**
   * What reading a block ahead comes across: any markup at all,
   * the `>` that ends a tag, and the names of tags.
   */
  const seen = {};
  const onMarkup = function() {
    seen.markup = true;
  };
  const onTagEnd = function() {
    seen.markup = seen.tagEnd = true;
  };
  const onTagName = function(start, end) {
    seen.markup = true;
    seen.names.push([start - fed, end - fed]);
  };
  const onCloseTag = function(start, end) {
    onTagName(start, end);
    seen.tagEnd = true;
  };
  const callbacks = new Proxy({
    ontext: ignore,
    onopentagname: onTagName,
    onclosetag: onCloseTag,
    onopentagend: onTagEnd,
    onselfclosingtag: onTagEnd
  }, { get: (target, name) => target[name] || onMarkup });

  return {
    keeps(start, end, marker, hasStartInside) {
      main.write(html.slice(read, start));
      fed += start - read;
      read = start;

      /**
       * Inside a tag but outside of a value, markup can't be filled
       * in by somebody else, so the template's author wrote the
       * block: `<div <% if (a > b) { %>class="c"<% } %>>`.
       */
      const from = main.state;
      const unquoted = unquotedStates.has(from);
      if (inTag(from) && !unquoted) {
        return true;
      }

      /**
       * Text that is filled in has its `<` escaped, so a marker with one
       * is the author's in text and in a value without quotes. Not in
       * XML mode though, where what is in a script is text as well.
       */
      if (marker.includes('<') && (unquoted || (from === textState && !xmlMode))) {
        return true;
      }

      work -= end - start;
      if (work < 0) {
        return false;
      }

      const block = html.slice(start, end);
      const quote = quotedStates.get(from);
      const ahead = Object.assign(Object.create(Object.getPrototypeOf(main)), main, { cbs: callbacks });
      let stray = false;
      let last = 0;
      seen.markup = seen.tagEnd = false;
      seen.names = [];

      /**
       * `title="{{t "hello"}}"` has the quote of its attribute inside
       * the block. Read as markup the value ends at the first one,
       * and the second is a stray quote in the name of the next
       * attribute. Filling in values makes no such quote.
       */
      for (let at = quote ? block.indexOf(quote) : -1; at > -1; at = block.indexOf(quote, last)) {
        ahead.write(block.slice(last, at));
        const before = ahead.state;
        ahead.write(quote);
        stray ||= !seen.tagEnd && !quotedStates.has(before) && !quotedStates.has(ahead.state);
        last = at + 1;
      }
      ahead.write(block.slice(last));
      const to = ahead.state;

      /**
       * A value without quotes ends at a space, so a block that starts
       * in one may read on in its tag. It is only set aside when it
       * ends in that tag too, outside of a value that has quotes.
       */
      if (unquoted) {
        return !seen.tagEnd && !quotedStates.has(to);
      }

      /**
       * The block has to end in the markup it starts in. Text is the same
       * markup even past other tags, but a value of another tag is not,
       * and neither is a style for a block that starts in a title.
       */
      const same = to === from && (quote
        ? !seen.tagEnd
        : !enclosedStates.has(to) || (ahead.currentSequence === main.currentSequence && ahead.sequenceIndex === 0));

      /**
       * A plain block has no markup inside, or no quote of the value it
       * is in, so it reads the same once it is filled in. That can't
       * be told of the others when another block starts inside,
       * whose end marker may be the one that ends this block.
       */
      const plain = quote ? last === 0 : !seen.markup;
      if (same && plain) {
        return true;
      }
      if (hasStartInside()) {
        return false;
      }

      /**
       * The parser doesn't see the tags inside a block. If one is that of
       * a title, a script or the like, it drops the other tag of the
       * element, and a browser then reads the markup after it as
       * text, up to a `</title>` that somebody else filled in.
       * Inside `<svg>` or `<math>` a script is markup too.
       */
      const hasRawTextTag = !quote && seen.names.some(function(name) {
        const tag = block.slice(name[0], name[1]).toLowerCase();
        return rawTextElements.has(tag) || tag === 'svg' || tag === 'math';
      });
      if (hasRawTextTag) {
        return false;
      }

      /**
       * A block that ends in other markup is still set aside when it reads
       * like one which the author wrote. In text that is a block which
       * ends in a tag and has no other tag, like `{{#if a<b}}`.
       */
      if (!quote) {
        return same || (from === textState && inTag(to) && !seen.tagEnd);
      }

      /**
       * In a value it is one with a stray quote in its tag. Only a block
       * with a `<` in its marker may read on past the end of that tag,
       * as `<%= a("b") %>` does. No block may end in a value that has
       * the other quote, as that hides the quote from the parser.
       */
      return same || (stray && (seen.tagEnd ? marker.includes('<') : !quotedStates.has(to)));
    },

    skip(token, end) {
      main.write(token);
      fed += token.length;
      read = end;
    }
  };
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

  const encodeCodeBlocks = function(html, xmlMode) {
    const kinds = Object.values(juiceCheerio.codeBlocks).map(function(block) {
      return { startRe: new RegExp(block.start, 'g'), endRe: new RegExp(block.end, 'g') };
    });
    const reader = createMarkupReader(html, xmlMode);
    let result = '';
    let last = 0;

    for (;;) {
      /**
       * The next start marker of any kind. Of two in the same place,
       * the kind that is listed first in `codeBlocks` is the one.
       */
      let kind;
      kinds.forEach(function(candidate) {
        if (candidate.start && candidate.start.index < last) {
          candidate.startRe.lastIndex = last;
          candidate.start = undefined;
        }
        if (candidate.start === undefined) {
          candidate.start = candidate.startRe.exec(html);
        }
        if (candidate.start && (!kind || candidate.start.index < kind.start.index)) {
          kind = candidate;
        }
      });
      if (!kind) {
        break;
      }

      const { start, startRe, endRe } = kind;
      /**
       * The end marker that was found for an earlier start is
       * still the next one, unless this one is past it.
       */
      if (!kind.end || kind.end.index < startRe.lastIndex) {
        endRe.lastIndex = startRe.lastIndex;
        kind.end = endRe.exec(html);
        kind.endIndex = endRe.lastIndex;
      }
      // With no end marker after this start, there is none after any later
      // start either, so stop instead of scanning to the end once per start.
      if (!kind.end) {
        kind.start = null;
        continue;
      }

      const end = kind.endIndex;
      const hasStartInside = function() {
        const inside = html.slice(startRe.lastIndex, end);
        return kinds.some((other) => inside.search(other.startRe) > -1);
      };

      if (reader.keeps(start.index, end, start[0], hasStartInside)) {
        const token = tokenPrefix + codeBlockLookup.length + '_';
        codeBlockLookup.push(html.slice(start.index, end));
        result += html.slice(last, start.index) + token;
        reader.skip(token, end);
        last = end;
      } else {
        // Not a code block, so the next one may start right after this marker.
        kind.start = undefined;
        startRe.lastIndex = Math.max(startRe.lastIndex, start.index + 1);
      }
    }

    return result + html.slice(last);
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

import render from 'dom-serializer';
import { Parser, Tokenizer } from 'htmlparser2';
import { DomHandler, isTag, Text } from 'domhandler';
import { appendChild, getText, prependChild, removeElement } from 'domutils';
import { createAdapter, filter } from './select.js';
import { checkElementDepth } from './utils.js';

/**
 * In XML mode htmlparser2 11 ends a processing instruction at `?>` and
 * leaves that `?` out of it, so `<?xml version="1.0"?>` is written
 * back as `<?xml version="1.0">`. One with no `?>`, or a `<!-->`,
 * swallows the rest of the document. Reading these two states
 * like in HTML mode keeps what earlier versions wrote back.
 *
 * htmlparser2 stays pinned to 11: from 12 on, HTML mode follows the
 * HTML spec and turns `<![if !mso]>`, `<?xml ?>` and `<?php ?>`
 * into comments, which breaks emails and templates.
 */
export class JuiceTokenizer extends Tokenizer {}

['stateInProcessingInstruction', 'stateBeforeComment'].forEach((state) => {
  JuiceTokenizer.prototype[state] = function(c) {
    const { xmlMode } = this;
    this.xmlMode = false;
    Tokenizer.prototype[state].call(this, c);
    this.xmlMode = xmlMode;
  };
});

/**
 * Stops at an element that is nested too deep, before the rest is read:
 * the parser takes quadratic time on deeply nested elements, so a
 * megabyte of open tags would keep it busy for several seconds.
 */
class JuiceHandler extends DomHandler {
  onopentag(name, attribs) {
    checkElementDepth(this.tagStack.length);
    super.onopentag(name, attribs);
  }
}

/**
 * css-select 7 follows Selectors Level 4, where `:empty` also matches
 * an element that only has whitespace in it. Browsers and email
 * clients don't, so an element with any text is not empty.
 */
const pseudos = {
  empty: (element) => !element.children.some((child) => isTag(child) || getText(child) !== ''),
};

/**
 * Parses a document and returns the part of the cheerio API that juice
 * uses on it, built on the parser, selector engine and serializer that
 * cheerio wraps. Code that takes a `$` also accepts a cheerio instance
 * from the caller, so it may only call methods that exist on both.
 */
export function load(html, options) {
  const parse = (markup) => {
    const parserOptions = { ...options, Tokenizer: JuiceTokenizer };
    const handler = new JuiceHandler(undefined, parserOptions);
    new Parser(handler, parserOptions).end(markup);
    return handler.root;
  };
  const root = parse(html);
  const adapter = createAdapter();

  class Nodes {
    constructor(nodes) {
      nodes.forEach((node, index) => {
        this[index] = node;
      });
      this.length = nodes.length;
    }

    toArray() {
      return Array.from(this);
    }

    get(index) {
      return this[index];
    }

    first() {
      return new Nodes(this.toArray().slice(0, 1));
    }

    each(fn) {
      this.toArray().forEach((node, index) => fn.call(node, index, node));
      return this;
    }

    filter(selector) {
      return new Nodes(filter(selector, this.toArray(), { xmlMode: options.xmlMode, root, pseudos, adapter }));
    }

    attr(name, value) {
      if (value === undefined) {
        return this[0].attribs[name];
      }
      return this.each((index, node) => {
        node.attribs[name] = `${value}`;
      });
    }

    removeAttr(name) {
      return this.each((index, node) => {
        delete node.attribs[name];
      });
    }

    text(value) {
      return this.each((index, node) => {
        node.children.slice().forEach(removeElement);
        appendChild(node, new Text(value));
      });
    }

    html() {
      return render(this[0].children, options);
    }

    append(content) {
      const nodes = $(content).toArray();
      return this.each((index, parent) => nodes.forEach((node) => appendChild(parent, node)));
    }

    prepend(content) {
      const nodes = $(content).toArray().reverse();
      return this.each((index, parent) => nodes.forEach((node) => prependChild(parent, node)));
    }

    remove() {
      return this.each((index, node) => removeElement(node));
    }
  }

  const $ = (content) => new Nodes(
    typeof content === 'string' ? parse(content).children : [].concat(content)
  );

  $.root = () => $(root);
  $.html = () => render(root, options);
  $.xml = () => render(root, { ...options, xmlMode: true });

  return $;
}

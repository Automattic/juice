/*!
 * Juice unit tests.
 */

/**
 * Test dependencies.
 */

import { load } from 'cheerio';
import juice from '../index.js';
import * as numbers from '../lib/numbers.js';
import { replaceVariables } from '../lib/variables.js';

const Selector = juice.Selector;
const Property = juice.Property;
const utils = juice.utils;

function cleanString(str) {
  return str.replace(/\s+/g, ' ').trim();
}

/**
 * Tests.
 */

it('extracting selectors', function() {
  const extract = utils.extract;

  expect(extract('#a')).toEqual(['#a']);
  expect(extract('#a, .b')).toEqual(['#a', '.b']);
  expect(extract('#a, .b,')).toEqual(['#a', '.b']);
  expect(extract('.test.a, #a.b')).toEqual(['.test.a', '#a.b']);
  expect(extract('a[type=text, a=b], .a, .b, #c #d')).toEqual(['a[type=text, a=b]', '.a', '.b', '#c #d']);
  expect(extract('a:not(.a,.b,.c)')).toEqual(['a:not(.a,.b,.c)']);
  expect(extract('a:not(.a,.b,.c), .b')).toEqual(['a:not(.a,.b,.c)', '.b']);
  expect(extract('a:not(.a,.b,[type=text]), .b')).toEqual(['a:not(.a,.b,[type=text])', '.b']);
  expect(extract('a:not(.a,.b,[type=text, a=b]), .b')).toEqual(['a:not(.a,.b,[type=text, a=b])', '.b']);
});

it('selector specificity comparison', function() {
  const compare = utils.compare;

  expect(compare([0, 1, 2, 3], [0, 2, 0, 0])).toEqual([0, 2, 0, 0]);
  expect(compare([0, 2, 0, 0], [0, 1, 2, 3])).toEqual([0, 2, 0, 0]);

  // Check that the second reference is returned upon draws
  const b = [0, 1, 1, 4];
  expect(compare([0, 1, 1, 4], b)).toBe(b);

  expect(compare([0, 0, 0, 4], [0, 0, 0, 10])).toEqual([0, 0, 0, 10]);
  expect(compare([0, 0, 0, 10], [0, 0, 0, 4])).toEqual([0, 0, 0, 10]);

  expect(compare([0, 4, 0, 0], [0, 0, 100, 4])).toEqual([0, 4, 0, 0]);
  expect(compare([0, 0, 100, 4], [0, 4, 0, 0])).toEqual([0, 4, 0, 0]);

  expect(compare([0, 1, 1, 5], [0, 1, 1, 15])).toEqual([0, 1, 1, 15]);
  expect(compare([0, 1, 1, 15], [0, 1, 1, 5])).toEqual([0, 1, 1, 15]);
});

it('selector specificity calculator', function() {
  function spec(selector) {
    return new Selector(selector).specificity();
  }

  expect(spec('#test')).toEqual([0, 1, 0, 0]);
  expect(spec('#a #b #c')).toEqual([0, 3, 0, 0]);
  expect(spec('.a .b .c')).toEqual([0, 0, 3, 0]);
  expect(spec('div.a div.b div.c')).toEqual([0, 0, 3, 3]);
  expect(spec('div a span')).toEqual([0, 0, 0, 3]);
  expect(spec('#test input[type=text]')).toEqual([0, 1, 1, 1]);
  expect(spec('[type=text]')).toEqual([0, 0, 1, 0]);
  expect(spec('*')).toEqual([0, 0, 0, 0]);
  expect(spec('div *')).toEqual([0, 0, 0, 1]);
  expect(spec('div.a.b')).toEqual([0, 0, 2, 1]);
  expect(spec('div:not(.a):not(.b)')).toEqual([0, 0, 2, 1]);

  expect(spec('div.a')).toEqual([0, 0, 1, 1]);
  expect(spec('.a:first-child')).toEqual([0, 0, 2, 0]);
  expect(spec('tr:nth-child(odd)')).toEqual([0, 0, 1, 1]);
  expect(spec('tr:nth-child(2n + 1)')).toEqual([0, 0, 1, 1]);
  expect(spec('td:nth-child(1 of .c)')).toEqual([0, 0, 2, 1]);
  expect(spec('td:nth-child(2n+1 of .a, #b)')).toEqual([0, 1, 1, 1]);
  expect(spec('li:nth-last-child(odd of :not(.x))')).toEqual([0, 0, 2, 1]);
  expect(spec('td:not(:last-child)')).toEqual([0, 0, 1, 1]);
  expect(spec('p::before')).toEqual([0, 0, 0, 2]);
  expect(spec('p:before')).toEqual([0, 0, 0, 2]);
  expect(spec('p:first-line')).toEqual([0, 0, 0, 2]);
  expect(spec('div:not(.c)')).toEqual([0, 0, 1, 1]);
});

it('a rule with a pseudo-class wins over an earlier or later one with as many classes', function() {
  const inline = (css) => juice.inlineContent('<table><tr class="row"><td class="c">x</td></tr></table>', css);

  expect(inline('tr:nth-child(odd) { color: red; } .row { color: blue; }')).toContain('<tr class="row" style="color: red;">');
  expect(inline('td.c { color: blue; } td:first-child { color: red; }')).toContain('<td class="c" style="color: red;">');
  expect(inline('td:nth-child(1 of .c) { color: red; } td.c { color: blue; }')).toContain('<td class="c" style="color: red;">');
});

it('selector specificity for :is/:where/:has/:not', function() {
  function spec(s) {
    return new Selector(s).specificity();
  }

  // :where contributes 0 to specificity
  expect(spec(':where(#a)')).toEqual([0, 0, 0, 0]);
  expect(spec('.x:where(#a, .b)')).toEqual([0, 0, 1, 0]);
  expect(spec(':where(:where(#a))')).toEqual([0, 0, 0, 0]);

  // :is takes the max specificity across its args
  expect(spec(':is(#a, .b)')).toEqual([0, 1, 0, 0]); // #a wins
  expect(spec(':is(.a, .b)')).toEqual([0, 0, 1, 0]);
  expect(spec('div:is(.a, b)')).toEqual([0, 0, 1, 1]); // div + .a (.a > b)

  // :has takes the max specificity across its args
  expect(spec(':has(#a, .b)')).toEqual([0, 1, 0, 0]);
  expect(spec('p:has(> a.b)')).toEqual([0, 0, 1, 2]); // p + a.b

  // :not takes the max specificity across its args (was first-arg-only)
  expect(spec(':not(#a, .b)')).toEqual([0, 1, 0, 0]);
  expect(spec(':not(.a, #b)')).toEqual([0, 1, 0, 0]); // would have been [0,0,1,0]
  expect(spec('a:not(.x):not(.y)')).toEqual([0, 0, 2, 1]);
});

it('property comparison based on selector specificity', function() {
  function prop(k, v, sel) {
    return new Property(k, v, new Selector(sel));
  }

  let a = prop('color', 'white', '#woot');
  let b = prop('color', 'red', '#a #woot');

  expect(a.compare(b)).toBe(b);

  a = prop('background-color', 'red', '#a');
  b = prop('background-color', 'red', '.a.b.c');

  expect(a.compare(b)).toBe(a);

  a = prop('background-color', 'red', '#a .b.c');
  b = prop('background-color', 'red', '.a.b.c #c');

  expect(a.compare(b)).toBe(b);
});

describe('background attribute', function() {
  const inline = (value) => juice.inlineContent('<td></td>', `td { background-image: ${value}; }`, { preserveImportant: true });

  it('is the URL of a background-image that is a single image', function() {
    for (const value of ['url(a.png)', 'url("a.png")', 'url(\'a.png\')', 'URL(a.png)', 'url( "a.png" )', 'url(a.png) !important']) {
      expect(inline(value)).toContain(' background="a.png"');
    }
    expect(inline('url("it\'s (1).png")')).toContain(' background="it\'s (1).png"');
  });

  it('is not set from any other value', function() {
    for (const value of [
      'none', 'NONE', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', 'none !important',
      'none, none', 'url(a.png), url(b.png)', 'linear-gradient(red, blue)', 'conic-gradient(red, blue)',
      'var(--image)', 'image-set("a.png" 1x)', 'url()', 'url("")', 'url(a\\ b.png)'
    ]) {
      expect(inline(value)).not.toContain(' background=');
    }
  });
});

it('does not set a bgcolor attribute from a gradient', function() {
  expect(juice.inlineContent('<td></td>', 'td { background-color: linear-gradient(red, blue); }')).not.toContain(' bgcolor=');
});

it('property toString', function() {
  const a = new Property('color', 'white', new Selector('#woot'));

  expect(a.toString()).toBe('color: white;');
});

it('parse simple css into a object structure', function() {
  const parse = utils.parseCSS;

  const actual = parse('a, b { c: e; }');

  const a = actual[0];
  const b = actual[1];

  expect(a[0]).toBe('a');
  expect(a[1]['0']).toEqual({ type: 'property', name: 'c', value: 'e', position: { start: { line: 1, col: 8 }, end: { line: 1, col: 12 } }});
  expect(a[1].length).toBe(1);
  expect(a[1]).toEqual(b[1]);
});

it('parse complex css into a object structure', function() {
  const parse = utils.parseCSS;

  const actual = parse(['a, b { c: e; }', 'b.e #d { d: e; }','c[a=b] { d: e; }'].join('\n'));
  const a = actual[0];
  const b = actual[1];
  const bed = actual[2];
  const cab = actual[3];

  expect(a[1]).toEqual(b[1]);
  expect(bed[1].name).toBe(cab[1].name);
  expect(bed[1].value).toBe(cab[1].value);
});

it('test excludedProperties setting', function() {
  juice.excludedProperties = ['-webkit-font-smoothing'];
  expect(
    juice(
      '<div a="b">woot</div>',
      {extraCss: 'div { color: blue; -webkit-font-smoothing: antialiased; }'}
    )
  ).toBe('<div a="b" style="color: blue;">woot</div>');
  // Reset global setting
  juice.excludedProperties = [];
});

it('test juice', function() {
  expect(juice('<div a="b">woot</div>', {extraCss: 'div { color: red; }'}))
    .toBe('<div a="b" style="color: red;">woot</div>');
});

it('test consecutive important rules', function() {
  expect(juice.inlineContent('<p><a>woot</a></p>', 'p a {color: red !important;} a {color: black !important;}'))
    .toBe('<p><a style="color: red;">woot</a></p>');
});

it('test * specificity', function() {
  expect(
    juice.inlineContent('<div class="a"></div><div class="b"></div>',
      '* { margin: 0; padding: 0; } .b { margin: 0 !important; } .a { padding: 20px; }')
  ).toBe('<div class="a" style="margin: 0; padding: 20px;"></div><div class="b" style="padding: 0; margin: 0;"></div>');
});

it('test style attributes priority', function() {
  expect(juice.inlineContent('<div style="color: red;"></div>', 'div { color: black; }'))
    .toBe('<div style="color: red;"></div>');
});

it('test style attributes and important priority', function() {
  expect(juice.inlineContent('<div style="color: red;"></div>', 'div { color: black !important; }'))
    .toBe('<div style="color: black;"></div>');
});

it('test style attributes and important priority', function() {
  expect(juice.inlineContent('<div style="color: red !important;"></div>', 'div { color: black !important; }'))
    .toBe('<div style="color: red;"></div>');
});

it('test that preserved text order is stable', function() {
  expect(
    utils.getPreservedText('div { color: red; } @media (min-width: 320px) { div { color: green; } } @media (max-width: 640px) { div { color: blue; } }', { mediaQueries: true }, juice.ignoredPseudos).replace(/\s+/g, ' ')
  ).toBe(' @media (min-width: 320px) { div { color: green; } } @media (max-width: 640px) { div { color: blue; } } ');
});

it('can handle style attributes with html entities', function () {
  // Without decodeStyleAttributes, the attribute can't be parsed, so it's kept as-is
  expect(
    juice('<style type="text/css">div {color: red;}</style><div style="font-family:&quot;Open Sans&quot;, sans-serif;"></div>')
  ).toBe('<div style="color: red; font-family:&quot;Open Sans&quot;, sans-serif;"></div>');

  // Expected results with decodeStyleAttributes: true
  expect(
    juice(
      '<style type="text/css">div {color: red;}</style><div style="font-family:&quot;Open Sans&quot;, sans-serif;"></div>',
      { decodeStyleAttributes: true }
    )
  ).toBe("<div style=\"color: red; font-family: 'Open Sans', sans-serif;\"></div>");
});

it('keeps double quotes around strings that contain a single quote', function() {
  expect(juice.inlineContent('<p>x</p>', 'p { font-family: "O\'Reilly Sans", "Open Sans"; }'))
    .toBe('<p style="font-family: &quot;O\'Reilly Sans&quot;, \'Open Sans\';">x</p>');

  expect(juice.inlineContent('<p>x</p>', 'p { background: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E"); }'))
    .toBe('<p style="background: url(&quot;data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E&quot;);">x</p>');

  expect(juice.inlineContent('<p>x</p>', 'p { quotes: \'"\' "\\""; }'))
    .toBe('<p style="quotes: \'&quot;\' \'\\&quot;\';">x</p>');
});

it('inlineDuplicateProperties', function() {
  // Same selector with duplicate properties
  expect(
    juice.inlineContent('<div class="test"></div>', '.test { background-color: black; background-color: rgba(0,0,0,0.5); }')
  ).toBe('<div class="test" style="background-color: black; background-color: rgba(0,0,0,0.5);"></div>');

  // Different selectors - without `inlineDuplicateProperties`, only highest specificity is kept
  expect(
    juice.inlineContent('<div class="test"></div>', 'div { background-color: red; } .test { background-color: blue; }')
  ).toBe('<div class="test" style="background-color: blue;"></div>');

  // Different selectors - with `inlineDuplicateProperties`, all are preserved in specificity order
  expect(
    juice.inlineContent('<div class="test"></div>', 'div { background-color: red; } .test { background-color: blue; }', { inlineDuplicateProperties: true })
  ).toBe('<div class="test" style="background-color: red; background-color: blue;"></div>');

  // Multiple selectors with multiple properties each - complex case
  expect(
    juice.inlineContent('<div class="test"></div>', 'div { background-color: red; } .test { background-color: black; background-color: rgba(0,0,0,0.5); }', { inlineDuplicateProperties: true })
  ).toBe('<div class="test" style="background-color: red; background-color: black; background-color: rgba(0,0,0,0.5);"></div>');

  // Multiple classes on same element - without `inlineDuplicateProperties`, only last wins
  expect(
    juice.inlineContent('<div class="bg-black bg-black-50"></div>', '.bg-black { background-color: black; } .bg-black-50 { background-color: rgba(0,0,0,0.5); }')
  ).toBe('<div class="bg-black bg-black-50" style="background-color: rgba(0,0,0,0.5);"></div>');

  // Multiple classes on same element - with `inlineDuplicateProperties`, both are preserved
  expect(
    juice.inlineContent('<div class="bg-black bg-black-50"></div>', '.bg-black { background-color: black; } .bg-black-50 { background-color: rgba(0,0,0,0.5); }', { inlineDuplicateProperties: true })
  ).toBe('<div class="bg-black bg-black-50" style="background-color: black; background-color: rgba(0,0,0,0.5);"></div>');

  // HTML email use case - solid color fallback for rgba
  expect(
    juice.inlineContent('<div class="header"></div>', '.header { background-color: #000; background-color: rgba(0,0,0,0.8); }', { inlineDuplicateProperties: true })
  ).toBe('<div class="header" style="background-color: #000; background-color: rgba(0,0,0,0.8);"></div>');
});

it('data-juice-duplicates', function() {
  const css = 'div { background-color: red; } .test { background-color: blue; }';

  // attribute present (no value) enables duplicates even when the option is off
  expect(
    juice.inlineContent('<div class="test" data-juice-duplicates></div>', css)
  ).toBe('<div class="test" style="background-color: red; background-color: blue;"></div>');

  // data-juice-duplicates="true" enables duplicates
  expect(
    juice.inlineContent('<div class="test" data-juice-duplicates="true"></div>', css)
  ).toBe('<div class="test" style="background-color: red; background-color: blue;"></div>');

  // data-juice-duplicates="false" disables duplicates even when the option is on
  expect(
    juice.inlineContent('<div class="test" data-juice-duplicates="false"></div>', css, { inlineDuplicateProperties: true })
  ).toBe('<div class="test" style="background-color: blue;"></div>');

  // the attribute is stripped from output regardless of whether it matched a rule
  expect(
    juice.inlineContent('<div data-juice-duplicates></div>', 'span { color: red; }')
  ).toBe('<div></div>');
});

it('data-juice-important', function() {
  const css = '.test { color: red !important; }';

  // attribute present (no value) preserves !important even when the option is off
  expect(
    juice.inlineContent('<div class="test" data-juice-important></div>', css)
  ).toBe('<div class="test" style="color: red !important;"></div>');

  // data-juice-important="true" preserves !important
  expect(
    juice.inlineContent('<div class="test" data-juice-important="true"></div>', css)
  ).toBe('<div class="test" style="color: red !important;"></div>');

  // data-juice-important="false" strips !important even when the option is on
  expect(
    juice.inlineContent('<div class="test" data-juice-important="false"></div>', css, { preserveImportant: true })
  ).toBe('<div class="test" style="color: red;"></div>');

  // the attribute is stripped from output regardless of whether it matched a rule
  expect(
    juice.inlineContent('<div data-juice-important></div>', 'span { color: red; }')
  ).toBe('<div></div>');
});

it('removeInlinedSelectors', function() {
  // Basic test - inlined selectors should be removed, media queries preserved
  let result = juice(
    '<style>div { color: red; } .test { background: blue; } @media (max-width: 600px) { div { color: green; } }</style><div class="test">Hello</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'styles should be inlined').toContain('style="color: red; background: blue;"');
  expect(result, 'style tag should be preserved').toContain('<style>');
  expect(result, 'media query should be preserved').toContain('@media');
  expect(result.indexOf('div {') === -1 || result.indexOf('@media') < result.indexOf('div {')).toBe(true);
  expect(result, '.test rule should be removed').not.toContain('.test {');

  // Multiple selectors - all inlined selectors should be removed
  result = juice(
    '<style>div { color: red; } p { color: blue; } span { color: green; }</style><div>A</div><p>B</p>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'div styles should be inlined').toContain('style="color: red;"');
  expect(result, 'p styles should be inlined').toContain('style="color: blue;"');
  expect(result, 'non-matched span rule should be preserved').toContain('span {');
  expect(result, 'inlined div rule should be removed').not.toContain('div {');
  expect(result, 'inlined p rule should be removed').not.toContain('p {');

  // Preserve @font-face
  result = juice(
    '<style>@font-face { font-family: "MyFont"; } div { color: red; }</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true, preserveFontFaces: true }
  );
  expect(result, 'font-face should be preserved').toContain('@font-face');
  expect(result, 'inlined div rule should be removed').not.toContain('div {');

  // Preserve keyframes
  result = juice(
    '<style>@keyframes slide { from { left: 0; } } div { color: red; }</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true, preserveKeyFrames: true }
  );
  expect(result, 'keyframes should be preserved').toContain('@keyframes');
  expect(result, 'inlined div rule should be removed').not.toContain('div {');

  // Preserve pseudos like :hover
  result = juice(
    '<style>div { color: red; } div:hover { color: blue; }</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true, preservePseudos: true }
  );
  expect(result, 'div styles should be inlined').toContain('style="color: red;"');
  expect(result, 'hover pseudo should be preserved').toContain(':hover');
  expect(result, 'inlined div rule should be removed').not.toContain('div {');

  // When all rules are inlined, style tag should be removed
  result = juice(
    '<style>div { color: red; }</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'empty style tag should be removed').not.toContain('<style>');

  // Partial selector match - if selector has multiple comma-separated selectors and only some match
  result = juice(
    '<style>div, p, span { color: red; }</style><div>A</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'matched selector should be inlined').toContain('style="color: red;"');
  // The remaining selectors (p, span) should still be in the style tag
  expect(result, 'style tag should be preserved').toContain('<style>');
  expect(result, 'unmatched selectors should be preserved').toContain('p');
  expect(result).toContain('span');

  // Works with extraCss option
  result = juice(
    '<div class="test">Hello</div>',
    {
      extraCss: 'div { color: red; } .test { background: blue; } @media print { div { color: black; } }',
      removeStyleTags: false,
      removeInlinedSelectors: true
    }
  );
  expect(result, 'styles should be inlined').toContain('style="color: red; background: blue;"');
  expect(result, 'style tag should be preserved').toContain('<style>');
  expect(result, 'media query should be preserved').toContain('@media print');
  expect(result.indexOf('div {') === -1 || result.indexOf('@media') < result.indexOf('div {')).toBe(true);
  expect(result, '.test rule should be removed').not.toContain('.test {');

  // `removeStyleTags` takes precedence over `removeInlinedSelectors`
  result = juice(
    '<style>div { color: red; } @media print { div { color: black; } }</style><div>Test</div>',
    { removeStyleTags: true, removeInlinedSelectors: true }
  );
  // `removeInlinedSelectors` shouldn't apply when `removeStyleTags` is true
  expect(result, 'media query should be preserved with removeStyleTags').toContain('@media print');

  // Email client targeting selectors
  // Make sure we don't remove CSS selectors that aren't in the original HTML
  result = juice(
    '<style>div { color: red; } u + .body .gmail-fix { display: block; }</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'div styles should be inlined').toContain('style="color: red;"');
  expect(result, 'Gmail targeting selector should be preserved').toContain('u + .body');
  expect(result, 'inlined div rule should be removed').not.toContain('div {');

  // Multiple email client targeting selectors
  result = juice(
    '<style>p { margin: 0; } u + .body .gmail { color: red; } #outlook a { padding: 0; } .ExternalClass { width: 100%; }</style><p>Test</p>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'p styles should be inlined').toContain('style="margin: 0;"');
  expect(result, 'Gmail selector should be preserved').toContain('u + .body');
  expect(result, 'Outlook selector should be preserved').toContain('#outlook');
  expect(result, 'Outlook.com selector should be preserved').toContain('.ExternalClass');
  expect(result, 'inlined p rule should be removed').not.toContain('p {');

  // Outlook.com (webmail) class prefix targeting
  result = juice(
    '<style>.header { background: blue; } [class~="x_header"] { max-width: 600px; }</style><div class="header">Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'header styles should be inlined').toContain('style="background: blue;"');
  expect(result, 'Outlook.com x_ prefix selector should be preserved').toContain('[class~="x_header"]');
  expect(result, 'inlined header rule should be removed').not.toContain('.header {');

  // Complex selectors
  result = juice(
    `
      <style>
        :where(.space-x-4>:not(:last-child)) {
          --tw-space-x-reverse: 0;
          margin-right: calc(1rem * var(--tw-space-x-reverse));
          margin-left: calc(1rem * calc(1 - var(--tw-space-x-reverse)));
        }
        div { color: red; }
      </style>
      <div class="space-x-4">
        <span>Item 1</span>
        <span>Item 2</span>
      </div>
    `,
    { removeStyleTags: false, removeInlinedSelectors: true, resolveCSSVariables: true }
  );

  expect(result, 'div styles should be inlined').toContain('style="color: red;"');
  expect(result, 'complex selector should be inlined').toContain(
    '<span style="margin-right: calc(1rem * 0); margin-left: calc(1rem * calc(1 - 0));">Item 1</span>'
  );
  expect(result, 'second span should be unchanged').toContain('<span>Item 2</span>');
  expect(result, 'inlined complex selector rule should be removed').not.toContain(':where(.space-x-4>:not(:last-child))');
  expect(result, 'style tag should be removed as all rules are inlined').not.toContain('<style>');
});

it('preserves styles in `data-embed` style tags', function() {
  const result = juice(
    '<style>div { color: blue; }</style><style data-embed>img {color: red}</style><div>Test</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result, 'div styles should be inlined').toContain('style="color: blue;"');
  expect(result, 'data-embed style tag content should be completely untouched').toContain('<style>img {color: red}</style>');
  expect(result, 'data-embed attribute should be removed').not.toContain('data-embed');
});

it('/* juice ignore */ (entire file)', function () {
  const css = '/* juice ignore */\nbody { color: red; }\n.test { color: blue; }';
  const html = '<body><div class="test">Hello</div></body>';

  expect(juice.inlineContent(html, css))
    .toBe('<body><div class="test">Hello</div></body>');
});

it('/* juice ignore next */ (rule)', function () {
  const css = `body { color: red; }
/* juice ignore next */
.test { color: blue; }
.other { color: green; }`;

  const html = '<body><div class="test">Test</div><div class="other">Other</div></body>';

  const result = juice.inlineContent(html, css);

  // body and .other should be inlined, but .test should not
  expect(result).toContain('style="color: red;');
  expect(result).toContain('style="color: green;');
  expect(result).not.toContain('color: blue');
});

it('/* juice ignore next */ (declaration)', function () {
  const css = `.test {
  color: red;
  /* juice ignore next */
  font-weight: bold;
  font-size: 14px;
}`;

  const html = '<div class="test">Hello</div>';

  const result = juice.inlineContent(html, css);

  // color and font-size should be inlined, but font-weight should not
  expect(result).toContain('color: red');
  expect(result).toContain('font-size: 14px');
  expect(result).not.toContain('font-weight');
});

it('/* juice start|end ignore */', function () {
  const css = `
body { color: red; }

/* juice start ignore */
.test { color: blue; }
.other { color: green; }
/* juice end ignore */

.inline { color: purple; }
`;
  const html = '<body><div class="test">Test</div><div class="other">Other</div><div class="inline">Inline</div></body>';

  const result = juice.inlineContent(html, css);

  // body and .inline should be inlined, but .test and .other should not
  expect(result).toContain('style="color: red;');
  expect(result).toContain('style="color: purple;');
  expect(result).not.toContain('color: blue');
  expect(result).not.toContain('color: green');
});

it('/* juice start|end ignore */ block is preserved', function () {
  const html = `
<html>
  <head>
    <style>
      body { margin: 0; }
      /* juice start ignore */
      a[x-apple-data-detectors] {
        color: inherit!important;
      }
      /* juice end ignore */
    </style>
  </head>
  <body>
    <a href="#">Link</a>
  </body>
</html>
`;

  const result = juice(html, { removeStyleTags: true });

  // The ignored block should be preserved in a style tag
  expect(result).toContain('<style>');
  expect(result).toContain('a[x-apple-data-detectors]');
  expect(result).toContain('color: inherit!important');
});

it('/* juice ignore next */ rule is preserved', function () {
  const html = `
<html>
  <head>
    <style>
      body { color: red; }
      /* juice ignore next */
      .special {
        color: blue;
      }
    </style>
  </head>
  <body>
    <div class="special">Text</div>
  </body>
</html>
`;

  const result = juice(html, { removeStyleTags: true });

  // body should be inlined
  expect(result).toContain('style="color: red;');
  // .special should be preserved in style tag
  expect(result).toContain('<style>');
  expect(result).toContain('.special');
});

it('/* juice ignore next */ declaration is preserved', function () {
  const html = `
<html>
  <head>
    <style>
      .test {
        color: red;
        /* juice ignore next */
        font-weight: bold;
        font-size: 14px;
      }
    </style>
  </head>
  <body>
    <div class="test">Text</div>
  </body>
</html>
`;

  const result = juice(html, { removeStyleTags: true });

  // color and font-size should be inlined
  expect(result).toContain('color: red');
  expect(result).toContain('font-size: 14px');
  // font-weight should be preserved in style tag
  expect(result).toContain('<style>');
  expect(result).toContain('.test');
  expect(result).toContain('font-weight: bold');
});

it('`preservedSelectors` option', function() {
  // Basic test - preserve specific selector with removeStyleTags
  let result = juice(
    '<style>div { color: red; } .preserve-me { background: blue; }</style><div class="preserve-me">Test</div>',
    { removeStyleTags: true, preservedSelectors: ['.preserve-me'] }
  );

  expect(cleanString(result))
    .toBe('<style> .preserve-me { background: blue; } </style><div class="preserve-me" style="color: red; background: blue;">Test</div>');

  // Preserve multiple selectors
  result = juice(
    `<style>
      p { margin: 0; }
      .keep-1 { color: red; }
      .keep-2 { color: blue; }
      span { padding: 0; }
    </style>
    <p class="keep-1 keep-2">A</p><span>B</span>`,
    { removeStyleTags: true, preservedSelectors: ['.keep-1', '.keep-2'] }
  );

  expect(cleanString(result))
    .toBe('<style> .keep-1 { color: red; } .keep-2 { color: blue; } </style> <p class="keep-1 keep-2" style="margin: 0; color: blue;">A</p><span style="padding: 0;">B</span>');

  // Works with removeInlinedSelectors
  result = juice(
    `<style>
      div { color: red; }
      .important { font-weight: bold; }
      .another { text-decoration: underline; }
    </style>
    <div class="important">Test</div>`,
    { removeStyleTags: false, removeInlinedSelectors: true, preservedSelectors: ['.important'] }
  );

  expect(cleanString(result))
    .toBe('<style>.important { font-weight: bold; } .another { text-decoration: underline; }</style> <div class="important" style="color: red; font-weight: bold;">Test</div>');

  // Email client targeting - include substring matches
  result = juice(
    `<style>
      p { color: black; }
      u + .body { color: white; }
      #outlook a { padding: 0; }
    </style>
    <p>Hello</p>`,
    {
      removeStyleTags: false,
      removeInlinedSelectors: true,
      preservedSelectors: ['body', '#outlook a']
    }
  );

  expect(cleanString(result))
    .toBe('<style>u + .body { color: white; } #outlook a { padding: 0; }</style> <p style="color: black;">Hello</p>');

  // Complex selectors
  result = juice(
    '<style>.btn { padding: 10px; } [class~="x_btn"] { color: blue; } div > p { margin: 0; }</style><div class="btn">Button</div><div><p>Text</p></div>',
    { removeStyleTags: false, removeInlinedSelectors: true, preservedSelectors: ['[class~="x_btn"]'] }
  );
  expect(result, 'attribute selector should be preserved').toContain('[class~="x_btn"]');
  expect(result, 'inlined .btn rule should be removed').not.toContain('.btn {');

  // Empty preservedSelectors array - should behave normally
  result = juice(
    '<style>div { color: red; }</style><div>Test</div>',
    { removeStyleTags: true, preservedSelectors: [] }
  );

  expect(result).toBe('<div style="color: red;">Test</div>');

  // Preserve with media queries and other preserves
  result = juice(
    '<style>div { color: red; } .m-0 { margin: 0; } @media print { div { color: black; } }</style><div>Test</div>',
    {
      removeStyleTags: false,
      removeInlinedSelectors: true,
      preservedSelectors: ['.m-0'],
      preserveMediaQueries: true
    }
  );

  expect(cleanString(result))
    .toBe('<style>.m-0 { margin: 0; } @media print { div { color: black; } }</style><div style="color: red;">Test</div>');
});

it('styleAttributeName option writes to a custom attribute', function() {
  const html = '<div class="foo">x</div>';
  const css = '.foo { color: red; }';
  const result = juice.inlineContent(html, css, { styleAttributeName: 'data-style' });
  expect(result).toContain('data-style="color: red;"');
  // bare `style=` (with no `data-` prefix) should not appear
  expect(/(?<![\w-])style=/.test(result)).toBe(false);
});

it('skips rules with unparseable selectors', function() {
  // postcss-safe-parser parses `!` as a rule selector. postcss-selector-parser
  // then throws on that selector text. selector.js catches the throw and
  // returns a null AST → handleRule takes its early-return path.
  const html = '<div class="x">y</div>';
  const css = '! { color: red; } .x { color: blue; }';
  const result = juice.inlineContent(html, css);
  expect(result).toContain('color: blue');
});

it('skips empty <style> elements during removeInlinedSelectors', function() {
  // Empty style tag triggers the "childNodes.length !== 1" early-return path.
  const result = juice(
    '<style></style><style>div { color: red; }</style><div>x</div>',
    { removeStyleTags: false, removeInlinedSelectors: true }
  );
  expect(result).toContain('style="color: red;"');
});

describe('inlinePseudoElements creates no element', function() {
  const inline = (css, options) => juice.inlineContent('<q>x</q>', css, { inlinePseudoElements: true, ...options });

  it('for content:none or content:normal', function() {
    const html = '<blockquote>x</blockquote>';
    const css = 'blockquote::before { content: ""; content: none; } blockquote::after { content: normal; }';

    expect(juice.inlineContent(html, css, { inlinePseudoElements: true })).toBe(html);
    expect(inline('q::before { content: NONE; color: red; } q::after { content: Normal; }')).toBe('<q>x</q>');
  });

  it('for a keyword that every property takes', function() {
    for (const value of ['initial', 'inherit', 'unset', 'revert', 'revert-layer']) {
      expect(inline(`q::before { content: ${value}; }`)).toBe('<q>x</q>');
    }
  });

  it('for a variable that is one of these, or that has no value', function() {
    expect(inline('q { --a: none; } q::before { content: var(--a); }')).toBe('<q>x</q>');
    expect(inline('q::before { content: var(--missing, normal); }')).toBe('<q>x</q>');
    expect(inline('q::before { content: var(--missing); }')).toBe('<q>x</q>');
  });

  it('for a rule that wins over one with text', function() {
    expect(inline('q::before { content: "a"; } q:not(.b)::before { content: none; }')).toBe('<q>x</q>');
    expect(inline('q::before { content: none !important; } q:not(.b)::before { content: "a"; }')).toBe('<q>x</q>');
  });

  it('but still does for an empty string', function() {
    expect(inline('q::before { content: ""; } q::after { content: none; content: \'\'; }')).toBe('<q><span></span>x<span></span></q>');
  });
});

it('inlinePseudoElements escapes markup in content strings', function() {
  const html = '<b>x</b>';
  const css = 'b::after { content: "<svg onload=alert(1)>"; }';
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  expect(result).toBe('<b>x<span>&lt;svg onload=alert(1)&gt;</span></b>');
});

it('inlinePseudoElements reads escapes and quotes in content strings', function() {
  const pseudoText = (content) => juice.inlineContent('<b>x</b>', 'b::before { content: ' + content + '; }', { inlinePseudoElements: true });
  expect(pseudoText('"\\2022"')).toBe('<b><span>\u2022</span>x</b>');
  expect(pseudoText('"\\201C a\\""')).toBe('<b><span>\u201Ca"</span>x</b>');
  expect(pseudoText('"it\'s" \'\\1F600\'')).toBe('<b><span>it\'s\u{1F600}</span>x</b>');
  expect(pseudoText('"counter(a)"')).toBe('<b><span>counter(a)</span>x</b>');
});

it('inlinePseudoElements resolves variables with fallbacks in content', function() {
  const pseudoText = (content) => juice.inlineContent('<b>x</b>', 'b { --a: "A"; --b: var(--a) "B"; } b::before { content: ' + content + '; }', { inlinePseudoElements: true });
  expect(pseudoText('var(--a, "c")')).toBe('<b><span>A</span>x</b>');
  expect(pseudoText('var(--missing, "c")')).toBe('<b><span>c</span>x</b>');
  expect(pseudoText('var(--missing, var(--a))')).toBe('<b><span>A</span>x</b>');
  expect(pseudoText('var(--b)')).toBe('<b><span>AB</span>x</b>');
  expect(pseudoText('var(--missing)')).toBe('<b>x</b>');
});

it('inlinePseudoElements escapes markup in attr() values', function() {
  const html = '<b title="<img src=x onerror=alert(1)>">x</b>';
  const css = 'b::after { content: attr(title); }';
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  expect(result).toBe('<b title="<img src=x onerror=alert(1)>">x<span>&lt;img src=x onerror=alert(1)&gt;</span></b>');
});

it('inlinePseudoElements does not double-escape entities in content', function() {
  const html = '<b title="Tom &amp; Jerry">x</b>';
  const css = 'b::before { content: "&nbsp;"; } b::after { content: attr(title); }';
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  expect(result).toBe('<b title="Tom &amp; Jerry"><span>&nbsp;</span>x<span>Tom &amp; Jerry</span></b>');
});

it('inlinePseudoElements does not double-escape content in an entity-encoding cheerio instance', function() {
  const $ = load('<b>x</b>');
  juice.inlineDocument($, 'b::after { content: "<svg onload=alert(1)>"; }', { inlinePseudoElements: true });
  expect($('b').html()).toBe('x<span>&lt;svg onload=alert(1)&gt;</span>');
});

it('inlinePseudoElements escapes markup in content in xmlMode', function() {
  const result = juice('<style>b::after { content: "<svg onload=alert(1)>"; }</style><b>x</b>', { inlinePseudoElements: true, xmlMode: true });
  expect(result).toBe('<b>x<span>&lt;svg onload=alert(1)&gt;</span></b>');
});

it('inlinePseudoElements supports upper-roman counter style', function() {
  const html = '<div>x</div>';
  const css = 'div { counter-reset: n 5; } div::before { content: counter(n, upper-roman); }';
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  // 5 in upper-roman = "V"
  expect(result).toContain('V');
});

it('inlinePseudoElements falls back to decimal for roman counters outside 1-3999', function() {
  const html = '<div>x</div>';
  const render = (value, style) => juice.inlineContent(
    html,
    `div { counter-reset: n ${value}; } div::before { content: counter(n, ${style}); }`,
    { inlinePseudoElements: true }
  );

  expect(render(3999, 'upper-roman')).toContain('<span>MMMCMXCIX</span>x</div>');
  expect(render(4000, 'upper-roman')).toContain('<span>4000</span>x</div>');
  expect(render(0, 'lower-roman')).toContain('<span>0</span>x</div>');
  expect(render(-3, 'upper-roman')).toContain('<span>-3</span>x</div>');
  expect(render(500000000000, 'upper-roman')).toContain('<span>500000000000</span>x</div>');
});

it('inlinePseudoElements supports lower-latin counter style', function() {
  const html = '<div>x</div>';
  const css = 'div { counter-reset: n 2; } div::before { content: counter(n, lower-latin); }';
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  // 2 in lower-latin = "b"
  expect(result).toContain('b');
});

it('counter-increment without counter-reset is a no-op', function() {
  const html = '<div>x</div>';
  const css = 'div { counter-increment: foo; } div::before { content: counter(foo); }';
  // foo was never reset → increment should be skipped, no crash
  const result = juice.inlineContent(html, css, { inlinePseudoElements: true });
  expect(typeof result).toBe('string');
});

it('parseCSS returns [] when the parser throws', function() {
  // safeParser throws on null/undefined input (lone catastrophic case);
  // parseCSS in non-strict mode swallows and returns an empty rule list.
  expect(utils.parseCSS(null)).toEqual([]);
});

it('parseCSS re-throws in strict mode', function() {
  expect(() => utils.parseCSS(null, { strict: true })).toThrow();
});

it('getPreservedText returns false when the parser throws', function() {
  expect(utils.getPreservedText(null, {})).toBe(false);
});

it('getPreservedText handles whole-file /* juice ignore */ directive', function() {
  const css = '/* juice ignore */\nbody { color: red; }';
  expect(utils.getPreservedText(css, {})).toBe('\n' + css + '\n');
});

it('removeInlinedSelectorsFromCSS returns "" when the parser throws', function() {
  expect(
    utils.removeInlinedSelectorsFromCSS(null, new Set(), { preservePseudos: false, preservedSelectors: [] }, [])
  ).toBe('');
});

it('Selector.specificity returns [0,0,0,0] for unparseable selectors', function() {
  // postcss-selector-parser throws on `!`; selector.js catches → parsed() returns null;
  // specificity() falls back to its default tuple.
  const sel = new Selector('!');
  expect(sel.specificity()).toEqual([0, 0, 0, 0]);
});

it('Selector.specificity returns [1,0,0,0] for unparseable style-attribute selectors', function() {
  // Same path as above but with the styleAttribute flag set — exercises the
  // other arm of the `styleAttribute ? 1 : 0` ternary in the fallback.
  const sel = new Selector('!', true);
  expect(sel.specificity()).toEqual([1, 0, 0, 0]);
});

it('numbers.romanize returns NaN for non-numeric input', function() {
  expect(numbers.romanize('abc')).toBeNaN();
});

it('flattens nested CSS rules before inlining', function() {
  const html = '<div class="card"><span class="title">x</span></div>';
  const css = '.card { color: red; & .title { font-weight: bold; } }';
  const result = juice.inlineContent(html, css);
  expect(result).toContain('class="card" style="color: red;"');
  expect(result).toContain('class="title" style="font-weight: bold;"');
});

describe('CSS nesting expansion', function() {
  const list = (prefix, count) => Array.from({ length: count }, (_, i) => '.' + prefix + i).join(',');

  it('skips CSS whose nesting expands quadratically (GHSA-3992-897f-ggm5)', function() {
    const start = Date.now();
    expect(juice(`<style>${list('a', 760)}{${list('b', 760)}{color:red}}</style><p class="a1 b1">x</p>`))
      .toBe('<p class="a1 b1">x</p>');
    expect(juice(`<style>${list('a', 760)}{${'.b{}color:red;'.repeat(760)}}</style><p>x</p>`))
      .toBe('<p>x</p>');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('throws in strict mode', function() {
    expect(() => utils.parseCSS(`${list('a', 760)}{${list('b', 760)}{color:red}}`, { strict: true }))
      .toThrow('CSS nesting expands to more than');
  });

  it('still flattens nested selector lists below the limit', function() {
    expect(juice(`<style>${list('a', 20)}{${list('b', 20)}{color:red}}</style><div class="a1"><p class="b1">x</p></div>`))
      .toBe('<div class="a1"><p class="b1" style="color: red;">x</p></div>');
  });
});

it('resolves CSS variables in style attributes of elements no rule matches', function() {
  let result = juice(
    '<style>.brand { --accent: #ff0000; }</style><div class="brand"><a href="#" style="color: var(--accent)">Link</a></div>'
  );
  expect(result).toBe('<div class="brand"><a href="#" style="color: #ff0000;">Link</a></div>');

  result = juice(
    '<style>p { margin: 0; }</style><div style="--accent: #ff0000;"><a href="#" style="color: var(--accent)">Link</a></div>'
  );
  expect(result).toContain('<a href="#" style="color: #ff0000;">Link</a>');
});

it('trims whitespace from custom property values in style attributes', function() {
  const result = juice(
    '<style>p { margin: 0; }</style><div style="--accent: #ff0000  "><a href="#" style="color: var(--accent)">Link</a></div>'
  );
  expect(result).toContain('<a href="#" style="color: #ff0000;">Link</a>');
});

describe('CSS variables in preserved CSS', function() {
  const media = '@media (max-width: 600px) { a { color: var(--brand); } }';
  const styles = (html, options) => Array.from(
    juice(html + '<a>x</a>', options).matchAll(/<style[^>]*>([^<]*)/g),
    (match) => match[1].replace(/\s+/g, ' ').trim()
  );

  it('stay defined', function() {
    expect(styles(`<style>:root { --brand: #c00; } ${media}</style>`)).toEqual([`:root { --brand: #c00; } ${media}`]);
    expect(styles('<style>:root { --brand: #c00; } a:hover { color: var(--brand); }</style>'))
      .toEqual([':root { --brand: #c00; } a:hover { color: var(--brand); }']);
  });

  it('stay defined in the order of the source', function() {
    const css = ':root { --brand: #c00; } @media (prefers-color-scheme: dark) { :root { --brand: #fff; } } ' + media;

    expect(styles(`<style>${css}</style>`)).toEqual([css]);
  });

  it('stay defined when another style tag uses them', function() {
    expect(styles(`<style>:root { --brand: #c00; }</style><style>${media}</style>`))
      .toEqual([':root { --brand: #c00; }', media]);
    expect(styles('<style>:root { --brand: #c00; }</style><style media="print">a { color: var(--brand); }</style>'))
      .toEqual([':root { --brand: #c00; }', 'a { color: var(--brand); }']);
  });

  it('stay defined when they are used by another variable', function() {
    const css = `:root { --red: #c00; --brand: var(--red); } ${media}`;

    expect(styles(`<style>${css}</style>`)).toEqual([css]);
  });

  it('stay defined in extraCss', function() {
    expect(styles('', { extraCss: ':root { --brand: #c00; } ' + media })).toEqual([':root { --brand: #c00; } ' + media]);
  });

  it('are the only thing that is kept of an inlined rule', function() {
    expect(styles(`<style>:root, a:hover { --brand: #c00; --other: 1px; margin: 0; } ${media}</style>`))
      .toEqual([`:root { --brand: #c00; } a:hover { --brand: #c00; --other: 1px; margin: 0; } ${media}`]);
  });

  it('are removed when only inlined rules use them', function() {
    const css = ':root { --brand: #c00; } a { color: var(--brand); }';

    expect(styles(`<style>${css}</style>`)).toEqual([]);
    expect(styles(`<style>${css} @media print { a { margin: 0; } }</style>`)).toEqual(['@media print { a { margin: 0; } }']);
  });
});

describe('replaceVariables', function() {
  const el = {
    styleProps: { '--color': { value: 'red' }, '--gap': { value: '10px' } }
  };

  it('resolves variables and falls back to defaults', function() {
    expect(replaceVariables(el, 'var(--color)')).toBe('red');
    expect(replaceVariables(el, 'var(--missing, blue)')).toBe('blue');
    expect(replaceVariables(el, 'var(--gap , 20px)')).toBe('10px');
  });

  it('preserves multi-argument and nested function calls', function() {
    expect(replaceVariables(el, 'rgb(255, 0, 0)')).toBe('rgb(255, 0, 0)');
    expect(replaceVariables(el, 'rgba(0,0,0,0.5)')).toBe('rgba(0,0,0,0.5)');
    expect(replaceVariables(el, 'var(--font, Arial, sans-serif)')).toBe('Arial, sans-serif');
    expect(replaceVariables(el, 'calc(1rem * var(--gap))')).toBe('calc(1rem * 10px)');
    expect(replaceVariables(el, 'var(--x, var(--color, rgb(0,0,0)))')).toBe('red');
  });

  it('leaves malformed parentheses untouched', function() {
    expect(replaceVariables(el, 'a(')).toBe('a(');
    expect(replaceVariables(el, 'no-name(1, 2))')).toBe('no-name(1, 2))');
    expect(replaceVariables(el, '(1, 2)')).toBe('(1, 2)');
    expect(replaceVariables(el, '((var(--color)))')).toBe('((red))');
  });

  it('does not hang on pathological input (ReDoS regression)', function() {
    const evil = 'a(' + ' '.repeat(100000);
    const start = Date.now();
    replaceVariables(el, evil);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('resolves many function calls in linear time', function() {
    const start = Date.now();
    replaceVariables(el, 'rgb(1,1,1) var(--color) '.repeat(20000));
    replaceVariables(el, 'var('.repeat(20000) + 'f('.repeat(20000) + ')'.repeat(40000));
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('only splits var() on its own top-level comma', function() {
    expect(replaceVariables(el, 'var(rgb(1, 2), x)')).toBe('x');
    expect(replaceVariables(el, 'var(--missing, rgb(1, 2), x)')).toBe('rgb(1, 2), x');
  });

  it('does not loop on cyclic variables (GHSA-3h66-wm86-pcq8)', function() {
    const cyclic = {
      styleProps: {
        '--a': { value: 'var(--a)' },
        '--b': { value: 'var(--c)' },
        '--c': { value: 'var(--b)' },
        '--d': { value: 'var(--d, red)' }
      }
    };
    expect(replaceVariables(cyclic, 'var(--a)')).toBe('var(--a)');
    expect(replaceVariables(cyclic, 'var(--b)')).toBe('var(--b)');
    expect(replaceVariables(cyclic, 'var(--d, red)')).toBe('red');
    expect(juice('<p style="--a:var(--a);color:var(--a)"></p>'))
      .toBe('<p style="color: var(--a);"></p>');
    expect(juice('<style>p{--a:var(--b);--b:var(--a);color:var(--a)}</style><p></p>'))
      .toBe('<p style="color: var(--a);"></p>');
  });

  it('caps exponential expansion of nested variables', function() {
    const styleProps = { '--v0': { value: 'x' } };
    for (let i = 1; i <= 40; i++) {
      styleProps[`--v${i}`] = { value: `var(--v${i - 1}) var(--v${i - 1})` };
    }
    const start = Date.now();
    const result = replaceVariables({ styleProps }, 'var(--v40)');
    expect(Date.now() - start).toBeLessThan(1000);
    expect(result.length).toBeLessThan(128 * 1024);
  });

  it('does not overflow the stack on long variable chains', function() {
    const styleProps = { '--v0': { value: 'x' } };
    for (let i = 1; i <= 10000; i++) {
      styleProps[`--v${i}`] = { value: `var(--v${i - 1})` };
    }
    expect(replaceVariables({ styleProps }, 'var(--v50)')).toBe('x');
    expect(() => replaceVariables({ styleProps }, 'var(--v10000)')).not.toThrow();
  });

  it('does not expand $ replacement patterns in values', function() {
    const dollar = { styleProps: { '--a': { value: '$&-$`' } } };
    expect(replaceVariables(dollar, 'x var(--a)')).toBe('x $&-$`');
    expect(replaceVariables(el, 'x var(--missing, $&-$`)')).toBe('x $&-$`');
  });
});

describe('non-string html input', function() {
  const html = '<style>p{color:red}</style><p>x</p>';

  it('juice() throws a TypeError naming the input type', function() {
    expect(() => juice(Buffer.from(html))).toThrow(new TypeError(
      'juice expects an HTML string, got Buffer. If you read it from a file, pass \'utf8\' as the encoding or call .toString() on it.'
    ));
    expect(() => juice(undefined)).toThrow(new TypeError('juice expects an HTML string, got undefined.'));
    expect(() => juice(null)).toThrow(new TypeError('juice expects an HTML string, got null.'));
    expect(() => juice(42)).toThrow(new TypeError('juice expects an HTML string, got number.'));
  });

  it('inlineContent() throws the same TypeError', function() {
    expect(() => juice.inlineContent(Buffer.from('<p>x</p>'), 'p{color:red}')).toThrow(/got Buffer/);
  });

  it('juiceResources() passes the TypeError to its callback, asynchronously', () => new Promise((resolve) => {
    let returned = false;
    juice.juiceResources(Buffer.from(html), {}, (err, result) => {
      expect(returned).toBe(true);
      expect(err).toBeInstanceOf(TypeError);
      expect(err.message).toMatch(/got Buffer/);
      expect(result).toBeUndefined();
      resolve();
    });
    returned = true;
  }));

  it('still accepts strings', function() {
    expect(juice(html)).toBe('<p style="color: red;">x</p>');
  });
});

describe('ignored pseudos in a selector list', function() {
  const html = (css) => `<style>${css}</style><a class="btn" href="#">x</a>`;
  const inlined = '<a class="btn" href="#" style="color: red;">x</a>';

  it.each([
    ['a, a:hover { color: red; }', 'a:hover'],
    ['a:hover, a { color: red; }', 'a:hover'],
    ['.btn, a, .btn:focus { color: red; }', '.btn:focus'],
    ['a, a::first-letter { color: red; }', 'a::first-letter'],
    ['a:hover, a, a:focus { color: red; }', 'a:hover, a:focus'],
  ])('keeps %s in a <style> tag wherever the pseudo is in the list', function(css, selector) {
    expect(juice(html(css))).toBe(`<style>\n${selector} {\n  color: red;\n}\n</style>${inlined}`);
  });

  it('drops the rule when preservePseudos is false', function() {
    expect(juice(html('a, a:hover { color: red; }'), { preservePseudos: false })).toBe(inlined);
  });

  it('still removes a selector list without an ignored pseudo', function() {
    expect(juice(html('a, .btn { color: red; } .btn:hover { color: blue; }')))
      .toBe(`<style>\n.btn:hover {\n  color: blue;\n}\n</style>${inlined}`);
  });

  it('adds !important to the kept rule with addImportantToPseudoClasses', function() {
    expect(juice(html('a, a:hover { color: red; }'), { addImportantToPseudoClasses: true }))
      .toBe(`<style>\na:hover {\n  color: red !important;\n}\n</style>${inlined}`);
  });

  it('does not apply important pseudo styles to plain selectors', function() {
    const css = 'a, a:hover { color: #06c; } .btn { color: #fff; background: #06c; }';
    expect(juice(html(css), { addImportantToPseudoClasses: true }))
      .toBe('<style>\na:hover {\n  color: #06c !important;\n}\n</style>' +
        '<a class="btn" href="#" style="color: #fff; background: #06c;">x</a>');
  });

  it('keeps the entire selector list when a preserved selector matches', function() {
    expect(juice(html('a, a:hover { color: red; }'), { preservedSelectors: ['a'] }))
      .toBe(`<style>\na, a:hover {\n  color: red;\n}\n</style>${inlined}`);
  });
});

describe('pseudo-elements that cannot be inlined', function() {
  const html = (css) => `<style>${css}</style><h3>abc</h3>`;

  it.each([
    'h3::first-letter { color: red; }',
    'h3:first-letter { color: red; }',
    'h3::first-line { color: red; }',
    'h3:first-line { color: red; }',
    'h3::marker { color: red; }',
    'h3::selection { color: red; }',
    'h3::placeholder { color: red; }',
  ])('keeps %s in a <style> tag instead of dropping it', function(css) {
    const result = juice(html(css));
    expect(result).toMatch(/<style>[\s\S]*color: red;[\s\S]*<\/style>/);
    expect(result).toContain('<h3>abc</h3>');
  });

  it('drops them when preservePseudos is false, like other ignored pseudos', function() {
    expect(juice(html('h3::first-letter { color: red; }'), { preservePseudos: false })).toBe('<h3>abc</h3>');
  });

  it('still inlines the rest of the rules', function() {
    expect(juice(html('h3 { font-size: 20px; } h3::first-letter { color: red; }')))
      .toBe('<style>\nh3::first-letter {\n  color: red;\n}\n</style><h3 style="font-size: 20px;">abc</h3>');
  });
});

describe('xmlMode with < inside style tags', function() {
  const page = (css) => `<html><head><style>${css}</style></head><body><div>Hello</div></body></html>`;

  it('leaves style tags without < as they are', function() {
    expect(juice(page('div { color: red; }'), { xmlMode: true, removeStyleTags: false }))
      .toBe('<html><head><style>div { color: red; }</style></head><body><div style="color: red;">Hello</div></body></html>');
  });

  it('inlines CSS whose comments contain tag-like text', function() {
    const css = '\n/* <div> Tag literal in comment */\ndiv { color: red; }\n';
    expect(juice(page(css), { xmlMode: true }))
      .toBe('<html><head/><body><div style="color: red;">Hello</div></body></html>');
    expect(juice(page(css), { xmlMode: true, removeStyleTags: false }))
      .toBe(`<html><head><style>${css}</style></head><body><div style="color: red;">Hello</div></body></html>`);
  });

  it.each([
    '(width < 600px)',
    '(width<600px)',
    '(600px < width)',
    '(600px<width)',
    '(400px <= width <= 700px)',
  ])('keeps the range media query %s and still inlines', function(query) {
    const result = juice(page(`div { color: red; } @media ${query} { div { color: blue; } }`), { xmlMode: true });
    expect(result).toContain('<div style="color: red;">Hello</div>');
    expect(result).toContain(`@media ${query} {`);
  });
});

describe('xmlMode with CDATA in style tags', function() {
  const page = (css) => `<html><head><style>${css}</style></head><body><div>Hello</div></body></html>`;
  const inlined = '<div style="color: red;">Hello</div>';

  it('inlines CSS from a CDATA section', function() {
    expect(juice(page('<![CDATA[ div { color: red; } ]]>'), { xmlMode: true }))
      .toBe(`<html><head/><body>${inlined}</body></html>`);
  });

  it('inlines CSS from a CDATA section wrapped in CSS comments', function() {
    expect(juice(page('/*<![CDATA[*/ div { color: red; } /*]]>*/'), { xmlMode: true }))
      .toBe(`<html><head/><body>${inlined}</body></html>`);
  });

  it('handles < inside the CDATA section', function() {
    expect(juice(page('<![CDATA[ /* <div> */ div { color: red; } ]]>'), { xmlMode: true }))
      .toBe(`<html><head/><body>${inlined}</body></html>`);
  });

  it('keeps preserved rules inside the CDATA section', function() {
    const result = juice(page('<![CDATA[ div { color: red; } @media (width<600px) { div { color: blue; } } ]]>'), { xmlMode: true });
    expect(result).toMatch(/<style><!\[CDATA\[\s*@media \(width<600px\) \{\s*div \{\s*color: blue;\s*\}\s*\}\s*\]\]><\/style>/);
    expect(result).toContain(inlined);
  });

  it('keeps the CSS comment wrapper around preserved rules', function() {
    const result = juice(page('/*<![CDATA[*/ div { color: red; } @media (width<600px) { div { color: blue; } } /*]]>*/'), { xmlMode: true });
    expect(result).toMatch(/<style>\/\*<!\[CDATA\[\*\/\s*@media \(width<600px\) \{[\s\S]*\}\s*\/\*\]\]>\*\/<\/style>/);
    expect(result).toContain(inlined);
  });

  it('removes inlined rules from the CDATA section with removeInlinedSelectors', function() {
    const result = juice(page('<![CDATA[ div { color: red; } p { color: blue; } ]]>'), { xmlMode: true, removeStyleTags: false, removeInlinedSelectors: true });
    expect(result).toMatch(/<style><!\[CDATA\[\s*p \{\s*color: blue;\s*\}\s*\]\]><\/style>/);
    expect(result).toContain(inlined);
  });

  it('leaves style tags alone outside of xmlMode', function() {
    expect(juice(page('div { color: red; }'))).toBe(`<html><head></head><body>${inlined}</body></html>`);
  });
});

describe('addImportantToPseudoClasses', function() {
  const html = (css) => `<style>${css}</style><a class="link">x</a><p>t</p>`;
  const opts = { addImportantToPseudoClasses: true };

  it('is off by default', function() {
    expect(juice(html('.link { color: red; } .link:hover { color: green; }')))
      .toBe('<style>\n.link:hover {\n  color: green;\n}\n</style><a class="link" style="color: red;">x</a><p>t</p>');
  });

  it('adds !important to declarations in pseudo-class rules', function() {
    expect(juice(html('.link { color: red; } .link:hover { color: green; text-decoration: none; }'), opts))
      .toBe('<style>\n.link:hover {\n  color: green !important;\n  text-decoration: none !important;\n}\n</style><a class="link" style="color: red;">x</a><p>t</p>');
  });

  it('handles pseudo-class rules inside media queries, and leaves other rules alone', function() {
    const result = juice(html('@media (max-width: 600px) { .link { color: red !important; } .link:focus { color: blue; } }'), opts);
    expect(result).toContain('.link:focus {\n    color: blue !important;');
    expect(result).toContain('.link {\n    color: red !important;');
  });

  it('does not double up existing !important', function() {
    expect(juice(html('.link:active { color: green !important; }'), opts)).toContain('color: green !important;\n');
  });

  it('leaves pseudo-elements alone', function() {
    const result = juice(html('p::first-letter { color: red; } p:first-line { color: blue; }'), opts);
    expect(result).toContain('color: red;');
    expect(result).toContain('color: blue;');
    expect(result).not.toContain('!important');
  });

  it('applies to style tags that are kept with removeStyleTags: false', function() {
    expect(juice(html('.link { color: red; } a:visited { color: purple; }'), { ...opts, removeStyleTags: false }))
      .toBe('<style>.link { color: red; } a:visited { color: purple !important; }</style><a class="link" style="color: red;">x</a><p>t</p>');
  });

  it('applies with removeInlinedSelectors', function() {
    expect(juice(html('.link { color: red; } .link:hover { color: green; }'), { ...opts, removeStyleTags: false, removeInlinedSelectors: true }))
      .toContain('color: green !important;');
  });

  it('skips style tags with data-embed', function() {
    expect(juice('<style data-embed>a:hover { color: green; }</style><a>x</a>', opts))
      .toBe('<style>a:hover { color: green; }</style><a>x</a>');
  });

  it('does nothing when ignoredPseudos has no pseudo-classes', function() {
    const originalIgnoredPseudos = juice.ignoredPseudos;
    juice.ignoredPseudos = ['first-letter'];
    try {
      expect(juice('<style>p::first-letter { color: red; }</style><p>t</p>', opts))
        .toBe('<style>\np::first-letter {\n  color: red;\n}\n</style><p>t</p>');
    } finally {
      juice.ignoredPseudos = originalIgnoredPseudos;
    }
  });

  it('applies to preserved extraCss', function() {
    expect(juice('<a>x</a>', { ...opts, extraCss: '@media (max-width: 600px) { a:hover { color: green; } }' }))
      .toContain('color: green !important;');
  });
});

describe('code blocks inside style attributes', function() {
  const css = '<style>.somediv { color: blue; }</style>';

  it('keeps template tags between declarations and puts inlined styles first', function() {
    expect(juice(css + '<div class="somediv" style="{{#if @first}} border-top: 1px solid #D7DFDF; {{/if}}"></div>'))
      .toBe('<div class="somediv" style="color: blue; {{#if @first}} border-top: 1px solid #D7DFDF; {{/if}}"></div>');
  });

  it('keeps if/else blocks', function() {
    expect(juice(css + '<div class="somediv" style="{{#if dark}}background: #000;{{else}}background: #fff;{{/if}}"></div>'))
      .toBe('<div class="somediv" style="color: blue; {{#if dark}}background: #000;{{else}}background: #fff;{{/if}}"></div>');
  });

  it('keeps EJS blocks', function() {
    expect(juice(css + '<div class="somediv" style="<% if (first) { %>border-top: 1px solid red;<% } %>"></div>'))
      .toBe('<div class="somediv" style="color: blue; <% if (first) { %>border-top: 1px solid red;<% } %>"></div>');
  });

  it('still merges attributes where the template tag is inside a value', function() {
    expect(juice(css + '<div class="somediv" style="border-top: 1px solid {{color}};"></div>'))
      .toBe('<div class="somediv" style="color: blue; border-top: 1px solid {{color}};"></div>');
  });

  it('keeps other style attributes that are not valid CSS as they are too', function() {
    expect(juice(css + '<div class="somediv" style="font-family: &quot;Inter&quot;"></div>'))
      .toBe('<div class="somediv" style="color: blue; font-family: &quot;Inter&quot;"></div>');
  });

  it('does not throw on generated junk in style attributes (issue #582)', function() {
    expect(juice('<style>p { color: red; }</style><p style="undefined;;;undefined">x</p><span style="undefined">y</span>'))
      .toBe('<p style="color: red; undefined;;;undefined">x</p><span style="undefined">y</span>');
  });
});

describe('code blocks performance', function() {
  it('handles many unterminated start markers in linear time (GHSA-7pph-rc7w-m95m)', function() {
    const start = Date.now();
    for (const marker of ['{{', '<%', '<#', '</#', '<@', '</@']) {
      juice('<p>x</p>' + marker.repeat(50000));
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('handles many start markers that do not start a code block in linear time', function() {
    const start = Date.now();
    juice('<b title="{{"></b>'.repeat(5000) + '}}');
    juice('<b title="<%"></b>'.repeat(5000) + '%>');
    juice('{{ a<b '.repeat(5000) + '}}');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('restores many code blocks in linear time', function() {
    const html = '<p>' + '{{a}}'.repeat(50000) + '</p>';
    const start = Date.now();
    expect(juice(html)).toBe(html);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('only restores placeholders for code blocks it set aside', function() {
    expect(juice('<p>JUICE_CODE_BLOCK_01_ {{a}} JUICE_CODE_BLOCK_1_</p>'))
      .toBe('<p>JUICE_CODE_BLOCK_01_ {{a}} JUICE_CODE_BLOCK_1_</p>');
  });

  it('keeps treating start and end markers as regular expressions', function() {
    juice.codeBlocks.BRACKETS = { start: '\\[\\[', end: '\\]\\]' };
    try {
      expect(juice('<style>p{color:red}</style><p>[[ a<b ]]</p>'))
        .toBe('<p style="color: red;">[[ a<b ]]</p>');
    } finally {
      delete juice.codeBlocks.BRACKETS;
    }
  });
});

describe('code blocks keep the context they were written in', function() {
  it('does not restore placeholders that are in the input', function() {
    expect(juice('<p>{{ " onerror="alert(1)" }}</p><img alt="JUICE_CODE_BLOCK_0_" src="x">'))
      .toBe('<p>{{ " onerror="alert(1)" }}</p><img alt="JUICE_CODE_BLOCK_0_" src="x">');
    expect(juice('<p title="{{<img src=x onerror=alert(1)>}}">JUICE_CODE_BLOCK_0_</p>'))
      .toBe('<p title="{{<img src=x onerror=alert(1)>}}">JUICE_CODE_BLOCK_0_</p>');
  });

  it('single-quotes attributes whose code blocks have double quotes', function() {
    expect(juice('<a href="{{url "home"}}">x</a>')).toBe('<a href=\'{{url "home"}}\'>x</a>');
    expect(juice('<p title=\'{{ "><img src=x onerror=alert(1)>" }}\'>x</p>'))
      .toBe('<p title=\'{{ "><img src=x onerror=alert(1)>" }}\'>x</p>');
    expect(juice('<p title="it\'s {{t "x"}}">x</p>')).toBe('<p title=\'it&#39;s {{t "x"}}\'>x</p>');
  });

  it('single-quotes style attributes that get code blocks with double quotes from a style element', function() {
    expect(juice('<style>p { color: {{ " onmouseover="alert(1)" }} }</style><p>x</p>'))
      .toBe('<p style=\'color: {{ " onmouseover="alert(1)" }};\'>x</p>');
  });

  it('escapes double quotes of code blocks that have both kinds of quote in attributes', function() {
    expect(juice('<p title="{{t "it\'s" }}">x</p>')).toBe('<p title="{{t &quot;it\'s&quot; }}">x</p>');
  });

  it('escapes markup in code blocks copied into text from elsewhere', function() {
    const html = '<style>p::before { content: attr(title) }</style><p title="{{<img src=x onerror=alert(1)>}}">x</p>';
    expect(juice(html, { inlinePseudoElements: true }))
      .toBe('<p title="{{<img src=x onerror=alert(1)>}}"><span>{{&lt;img src=x onerror=alert(1)&gt;}}</span>x</p>');
  });

  it('treats code blocks nested in other code blocks as part of them', function() {
    expect(juice('<p>{{ <% a %> }}</p>')).toBe('<p>{{ <% a %> }}</p>');
    const html = '<style>p::before { content: attr(title) }</style><p title="{{ <% <img src=x onerror=alert(1)> %> }}">x</p>';
    expect(juice(html, { inlinePseudoElements: true }))
      .toBe('<p title="{{ <% <img src=x onerror=alert(1)> %> }}"><span>{{ &lt;% &lt;img src=x onerror=alert(1)&gt; %&gt; }}</span>x</p>');
  });

  it('keeps code blocks as they are in the context they were written in', function() {
    const result = juice('<style>@media (max-width: 600px) { p { color: {{c}} } }</style><p>{{#if a}}<b>x</b>{{/if}}</p>');
    expect(result).toContain('color: {{c}};');
    expect(result).toContain('<p>{{#if a}}<b>x</b>{{/if}}</p>');
  });
});

describe('code blocks end in the markup they start in', function() {
  it('leaves a start marker in an attribute value alone when its end marker is after the tag', function() {
    for (const html of [
      '<img alt="{{" src="a"> }} hello <a title=" onfocus=alert(1) ">x</a>',
      '<img alt="{{" src="a"> "}} <a title=" onfocus=alert(1) ">x</a>',
      '<img alt="{{" src="a"> <a title="}} onfocus=alert(1) ">x</a>',
      '<img alt="<#" src="a"> <img alt="a=b onload=x() c" src="a">',
      '<img alt="{{t "x"}} {{" src="a"> }} hello <a title=" onfocus=alert(1) ">x</a>',
      '<img alt="<#" src="{{t "a"}}"> hello <a title=" onfocus=alert(1) ">x</a>'
    ]) {
      expect(juice(html).replaceAll('\'', '"')).toBe(html);
    }
    expect(juice('<img alt=\'{{\' src=\'a\'> }} hello <a title=\' onfocus=alert(1) \'>x</a>'))
      .toBe('<img alt="{{" src="a"> }} hello <a title=" onfocus=alert(1) ">x</a>');
    const xml = '<img alt="{{" src="a"/> }} hello <a title=" onfocus=alert(1) ">x</a>';
    expect(juice(xml, { xmlMode: true })).toBe(xml);
  });

  it('leaves it alone when its end marker is elsewhere in the tag', function() {
    expect(juice('<img alt="{{" class=\'}} onload=alert(1) \' title=" onload=alert(1) ">'))
      .toBe('<img alt="{{" class="}} onload=alert(1) " title=" onload=alert(1) ">');
    expect(juice('<td alt="<%" width=100%> hello <a title=" onfocus=alert(1) ">x</a></td>'))
      .toBe('<td alt="<%" width="100%"> hello <a title=" onfocus=alert(1) ">x</a></td>');
    const html = '<img alt="{{" {{attrs}} title=" onload=alert(1) ">';
    expect(juice(html)).toBe(html);
  });

  it('leaves a start marker in text alone when its end marker is in other markup', function() {
    for (const html of [
      '<b>{{</b> <a title="}} <p a onfocus=alert(1)>">x</a>',
      '<p>{{ hello</p> <img {{attrs}} alt="<img src=x onerror=alert(1)>">',
      '<title>{{</title><p title="}} onfocus=alert(1) ">x</p>',
      '<title>{{</title><script>var s = "}} </title><x a=-alert(1)->";</script>',
      '<!-- {{ --><p title="}} onfocus=alert(1) ">x</p>'
    ]) {
      expect(juice(html)).toBe(html);
    }
    expect(juice('<p>{{</p><a title="<#if c == "d">e</#if> }} <img src=x onerror=alert(1)>">x</a>'))
      .toBe('<p>{{</p><a title=\'<#if c == "d">e</#if> }} <img src=x onerror=alert(1)>\'>x</a>');
    expect(juice('<p>{{</p><div data-x={a:{b:1}} title="<img src=x onerror=alert(1)>">y</div>'))
      .toBe('<p>{{</p><div data-x="{a:{b:1}}" title="<img src=x onerror=alert(1)>">y</div>');
  });

  it('leaves it alone when a tag of a raw text element is in between', function() {
    const html = '<p>{{</p><noscript>}}</noscript><input value="</noscript><img src=x onerror=alert(1)>">';
    expect(juice(html)).toBe(html);
    const xml = '<p>{{</p><title>}}</title><input value="</title><img src=x onerror=alert(1)>"/>';
    expect(juice(xml, { xmlMode: true })).toBe(xml);
  });

  it('leaves it alone when a tag of svg or math is in between', function() {
    for (const html of [
      '<p>{{</p><svg><text>}}</text></svg><script type="application/ld+json">{"a":"<img src=x onerror=alert(1)>"}</script>',
      '<p>{{</p><math>}}</math><script type="application/ld+json">{"a":"<img src=x onerror=alert(1)>"}</script>',
      '<svg><text>{{</text></svg><p>}}</p><textarea></textarea><p title="</textarea><img src=x onerror=alert(1)>">x</p>'
    ]) {
      expect(juice(html)).toBe(html);
    }
  });

  it('leaves it alone when a stray quote is in its tag and it ends after the tag or in another value', function() {
    expect(juice('<img alt="{{" width="10"" src="a"> }} hello <a title=" onfocus=alert(1) ">x</a>'))
      .toBe('<img alt="{{" width="10" " src="a"> }} hello <a title=" onfocus=alert(1) ">x</a>');
    expect(juice('<img alt="{{" width="10"" class=\'}} a\' title=" onfocus=alert(1) ">'))
      .toBe('<img alt="{{" width="10" " class="}} a" title=" onfocus=alert(1) ">');
  });

  it('leaves a start marker in a value without quotes alone when its end marker is after the tag or in a quoted value', function() {
    expect(juice('<img alt={{ src=a> hello <a title="}} onfocus=alert(1) ">x</a>'))
      .toBe('<img alt="{{" src="a"> hello <a title="}} onfocus=alert(1) ">x</a>');
    expect(juice('<img alt={{ title="}} onfocus=alert(1) ">'))
      .toBe('<img alt="{{" title="}} onfocus=alert(1) ">');
  });

  it('leaves a start marker in the text of a script alone in XML mode when its end marker is in other markup', function() {
    const xml = '<script>var s = "<%";</script><p title="%> <img src=x onerror=alert(1)>">x</p>';
    expect(juice(xml, { xmlMode: true })).not.toContain('onerror="');
  });

  it('keeps code blocks that have the quotes of their attribute', function() {
    expect(juice('<a title="{{t "a" b="c d"}} {{t "e"}}" class="{{f}}">x</a>'))
      .toBe('<a title=\'{{t "a" b="c d"}} {{t "e"}}\' class="{{f}}">x</a>');
    expect(juice('<a title="<%= t("a") %>" href="<@url path="b"/>" class="<#if c == "d">e</#if>">x</a>'))
      .toBe('<a title=\'<%= t("a") %>\' href=\'<@url path="b"/>\' class=\'<#if c == "d">e</#if>\'>x</a>');
    expect(juice('<a href="{{ a ? "x=" : y }}">x</a>')).toBe('<a href=\'{{ a ? "x=" : y }}\'>x</a>');
    expect(juice('<a class="<%= a ? "x" : b > c ? "y" : "z" %>">x</a>'))
      .toBe('<a class=\'<%= a ? "x" : b > c ? "y" : "z" %>\'>x</a>');
  });

  it('keeps code blocks that have or span markup', function() {
    for (const html of [
      '{{#if a<b && c=="d"}}<p title="{{e}}">x</p>{{/if}}',
      '<% if (a<b) { %><p>x</p><% } else if (c > d) { %><p>y</p><% } %>',
      '<p>{{#each xs}}<b class="{{c}}">{{this}}</b>{{/each}}</p>',
      '<p>{{ "<b>" }} <%= a ? "<i>" : "" %></p>',
      '<div <% if (a > b) { %>class="c" <% } %> {{#if d}}hidden{{/if}}>x</div>',
      '<{{tag}} class="{{cls}}">x</{{tag}}>',
      '<!-- {{ a }} <% b %> --><title>{{ t }}</title><textarea>{{ u }} <% v %></textarea>'
    ]) {
      expect(juice(html)).toBe(html);
    }
  });

  it('keeps code blocks in text that have a `<` in their marker, whatever is inside', function() {
    for (const html of [
      '<head><%- css ? "<style>" + css + "</style>" : "" %></head><p>x</p>',
      '<p><%- icon ? "<svg><use href=\\"#i\\"/></svg>" : "" %></p>',
      '<%- js ? "<script src=" + js + "></script>" : "" %><p><%- a ? "<textarea>" : "</textarea>" %></p>'
    ]) {
      expect(juice(html)).toBe(html);
    }
    expect(juice('<style>svg { color: red }</style><p><%- a ? "<svg></svg>" : "" %></p>'))
      .toBe('<p><%- a ? "<svg></svg>" : "" %></p>');
  });

  it('keeps code blocks in a value without quotes', function() {
    expect(juice('<a href={{url}} class={{#if a}}b{{/if}} id=<%= a > b ? "c" : "d" %>>x</a>'))
      .toBe('<a href="{{url}}" class="{{#if a}}b{{/if}}" id=\'<%= a > b ? "c" : "d" %>\'>x</a>');
  });
});

describe('pseudo-element content and style element performance', function() {
  it('parses unterminated functions in content in linear time', function() {
    const spaces = ' '.repeat(50000);
    const start = Date.now();
    for (const fn of ['url', 'var', 'counter', 'attr']) {
      const css = `p::before { content: ${fn}(${spaces}x }`;
      expect(juice.inlineContent('<p>t</p>', css, { inlinePseudoElements: true })).toContain('<p>');
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('reads escaped quotes outside of strings in content in linear time', function() {
    const css = `p::before { content: ${'\\"'.repeat(100000)}; }`;
    const start = Date.now();
    expect(juice.inlineContent('<p>t</p>', css, { inlinePseudoElements: true })).toContain('<p>');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('still parses functions in content', function() {
    const render = (content) => juice.inlineContent(
      '<p title="T">t</p>',
      `p { --v: "V"; counter-reset: n 3; } p::before { content: ${content}; }`,
      { inlinePseudoElements: true }
    );
    expect(render('url( "a.png" )')).toContain('<img src="a.png">');
    expect(render('var( --v )')).toContain('<span>V</span>');
    expect(render('counter( n , upper-roman )')).toContain('<span>III</span>');
    expect(render('attr( title )')).toContain('<span>T</span>');
  });

  it('sets aside style elements in linear time in xmlMode', function() {
    const start = Date.now();
    juice('<p>x</p>' + '<style'.repeat(100000), { xmlMode: true });
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('checks the text around CDATA sections in linear time', function() {
    const start = Date.now();
    juice('<style>' + ' '.repeat(400000) + 'x<![CDATA[p{color:red}]]></style><p>x</p>', { xmlMode: true });
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('declaration value performance', function() {
  const html = '<table><tr><td>x</td></tr></table>';

  it('reads a long run of spaces in a value in linear time', function() {
    const spaces = ' '.repeat(100000);
    const start = Date.now();
    expect(juice.inlineContent(html, `td { color: a${spaces}b !important; }`)).toContain('b;">x</td>');
    expect(juice.inlineContent(html, `td { width: a${spaces}b; background-color: c${spaces}d; }`, { preserveImportant: true })).toContain('d">x</td>');
    expect(juice.inlineContent(html, `td { counter-reset: a${spaces}1; } td::before { content: counter(a); }`, { inlinePseudoElements: true })).toContain('<span>1</span>');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('takes !important off a value, with the spaces in front of it', function() {
    const css = 'td { color: red   !important; margin: 0!important; padding: 1px\n\t !important; }';
    expect(juice.inlineContent(html, css)).toContain('<td style="color: red; margin: 0; padding: 1px;">');
  });
});

describe('rule matching cost', function() {
  const rules = (n, rule) => '<style>' + Array.from({ length: n }, (_, i) => rule(i)).join('') + '</style>';

  it('queries documents with many top-level elements in linear time', function() {
    const start = Date.now();
    expect(juice('<style>p{color:red}</style>' + '<p>x</p>'.repeat(50000))).toContain('<p style="color: red;">x</p>');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('appends duplicate properties in linear time', function() {
    const html = rules(400, (i) => `p.c${i % 2}, p { margin: ${i}px; }`) + '<p data-juice-duplicates>x</p>'.repeat(400);
    const start = Date.now();
    expect(juice(html)).toContain('margin: 0px; margin: 1px; margin: 2px;');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('matches selectors with many descendant combinators in linear time', function() {
    const nested = (n) => '<div>'.repeat(n) + '<i>x</i>' + '</div>'.repeat(n);
    const start = Date.now();
    expect(juice(`<style>${'div '.repeat(300)}i{color:red}</style>` + nested(300))).toContain('<i style="color: red;">x</i>');
    for (const selector of ['i', 'i:first']) {
      expect(juice(`<style>p ${'div '.repeat(8)}${selector}{color:red}</style>` + nested(60))).toContain('<i>x</i>');
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('throws when selectors take too many steps to match', async function() {
    // The limit itself takes too long to reach when coverage is collected.
    vi.resetModules();
    vi.doMock('../lib/select.js', async (importOriginal) => {
      const select = await importOriginal();
      return { ...select, createAdapter: () => select.createAdapter(100000) };
    });
    const { default: limited } = await import('../index.js');
    vi.doUnmock('../lib/select.js');

    const tooMany = 'CSS selectors take more than 100000 steps to match';
    const nested = '<div>'.repeat(40) + '<i>x</i>' + '</div>'.repeat(40);
    const siblings = '<p>x</p>'.repeat(60) + '<i>x</i>';
    for (const selector of [`:is(p ${'div '.repeat(16)}i)`, `i:not(p ${'div '.repeat(16)}i)`]) {
      expect(() => limited(`<style>${selector}{color:red}</style>` + nested)).toThrow(tooMany);
    }
    expect(() => limited(`<style>u ~ ${'p ~ '.repeat(8)}i{color:red}</style>` + siblings)).toThrow(tooMany);
    expect(limited('<style>div i, p ~ i{color:red}</style>' + nested + siblings).match(/<i style="color: red;">/g)).toHaveLength(2);
  });

  it('throws when rules match elements too many times', function() {
    expect(() => juice(rules(1100, () => 'p{margin:0}') + '<p>x</p>'.repeat(1000)))
      .toThrow('CSS rules match elements more than 1000000 times');
  });

  it('throws when rules apply declarations to elements too many times', function() {
    const declarations = Array.from({ length: 1100 }, (_, i) => `margin:${i}px`).join(';');
    expect(() => juice(`<style>p{${declarations}}</style>` + '<p>x</p>'.repeat(1000)))
      .toThrow('CSS rules apply declarations to elements more than 1000000 times');
  });

  it('throws when the inlined styles are too long', function() {
    const html = `<style>p{--a:url(${'a'.repeat(60000)});background:var(--a)}</style>` + '<p>x</p>'.repeat(1200);
    expect(() => juice(html)).toThrow('Inlined styles are longer than 67108864 characters');
  });

  it('throws when the inlined text of pseudo elements is too long', function() {
    const html = `<style>p::before{content:"${'a'.repeat(60000)}"}</style>` + '<p>x</p>'.repeat(1200);
    expect(() => juice(html, { inlinePseudoElements: true }))
      .toThrow('Inlined styles are longer than 67108864 characters');
  });

  it('throws before matching when rules would be tested against elements too many times', function() {
    const start = Date.now();
    expect(() => juice(rules(7000, (i) => `.c${i}{margin:0}`) + '<p>x</p>'.repeat(7000)))
      .toThrow('CSS rules would be tested against elements more than 40000000 times');
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('counts :nth-* and sibling :has() rules as testing every sibling', function() {
    const siblings = '<div>' + '<p>x</p>'.repeat(40000) + '</div>';
    for (const selector of ['p:nth-child(odd)', 'p:not(:nth-of-type(2))', 'p:has(+ p)']) {
      const start = Date.now();
      expect(() => juice(`<style>${selector}{color:red}</style>` + siblings)).toThrow(/more than 40000000 times/);
      expect(Date.now() - start).toBeLessThan(1000);
    }
  });

  it('still inlines :has() and :nth-child() rules in large documents', function() {
    const css = rules(1500, (i) => `.r${i}{color:red}`) + '<style>td:has(> img){padding:0}tr:nth-child(odd) td{color:blue}</style>';
    const result = juice(css + '<table>' + '<tr><td><img src="x"><p>hi</p></td></tr>'.repeat(1000) + '</table>');
    expect(result).toContain('<tr><td style="padding: 0; color: blue;"><img src="x"><p>hi</p></td></tr><tr><td style="padding: 0;">');
  });
});

describe('deeply nested elements', function() {
  const nested = (n) => '<div>'.repeat(n) + 'x' + '</div>'.repeat(n);
  const tooDeep = 'HTML elements are nested more than 512 deep';

  it('inlines elements that are nested 512 deep', function() {
    expect(juice('<style>div{color:red}</style>' + nested(512))).toContain('<div style="color: red;">x</div>');
  });

  it('throws when elements are nested deeper', function() {
    expect(() => juice(nested(513))).toThrow(tooDeep);
    expect(() => juice(nested(513), { xmlMode: true })).toThrow(tooDeep);
    expect(() => juice.juiceDocument(load(nested(513)))).toThrow(tooDeep);
  });

  it('stops parsing at the first element that is too deep', function() {
    const start = Date.now();
    expect(() => juice('<div>'.repeat(200000))).toThrow(tooDeep);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('CSS counters with inlinePseudoElements', function() {
  const labels = (html) => [...html.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
  const run = (css, html) => labels(juice(`<style>${css}</style>${html}`, { inlinePseudoElements: true }));
  const headings = '<section id="nice"><h1>A</h1><h2>a</h2><h2>b</h2><h1>B</h1><h2>c</h2><h2>d</h2></section>';

  // Expected values below are what Chrome renders for the same CSS and HTML.

  it('resets a counter for the following siblings (issue #480)', function() {
    const css = `
      #nice { counter-reset: counterh1; }
      #nice h1 { counter-reset: counterh2; }
      #nice h1:before { counter-increment: counterh1; content: 'Part'counter(counterh1); }
      #nice h2:before { counter-increment: counterh2; content: counter(counterh1)"."counter(counterh2); }`;
    expect(run(css, headings)).toStrictEqual(['Part1', '1.1', '1.2', 'Part2', '2.1', '2.2']);
  });

  it('scopes a counter created by an increment on a pseudo-element to that pseudo-element', function() {
    const css = `
      #nice h1 { counter-reset: counterh2; }
      #nice h1:before { counter-increment: counterh1; content: 'Part'counter(counterh1); }
      #nice h2:before { counter-increment: counterh2; content: counter(counterh1)"."counter(counterh2); }`;
    expect(run(css, headings)).toStrictEqual(['Part1', '0.1', '0.2', 'Part1', '0.1', '0.2']);
  });

  it('does not let a sibling reset shadow a counter of the same name from the parent', function() {
    const css = `
      section { counter-reset: h1c h2c; }
      h1 { counter-reset: h2c; counter-increment: h1c; }
      h2 { counter-increment: h2c; }
      h1::before { content: counter(h1c) ". "; }
      h2::before { content: counter(h1c) "." counter(h2c) " "; }`;
    expect(run(css, headings)).toStrictEqual(['1. ', '1.1 ', '1.2 ', '2. ', '2.3 ', '2.4 ']);
  });

  it('creates nested counters for nested lists', function() {
    const css = `
      ol { counter-reset: item; }
      li { counter-increment: item; }
      li::before { content: counter(item) ") "; }`;
    const html = '<ol><li>a<ol><li>x</li><li>y</li></ol></li><li>b</li></ol>';
    expect(run(css, html)).toStrictEqual(['1) ', '1) ', '2) ', '2) ']);
  });

  it('starts a counter at 0 when it was never reset', function() {
    const css = 'p { counter-increment: n; } p::before { content: counter(n); }';
    expect(run(css, '<p>a</p><p>b</p>')).toStrictEqual(['1', '2']);
  });

  it('supports counter-set', function() {
    const css = 'div { counter-reset: n; } p { counter-increment: n; } p.jump { counter-set: n 10; } p::before { content: counter(n); }';
    expect(run(css, '<div><p>a</p><p class="jump">b</p><p>c</p></div>')).toStrictEqual(['1', '10', '11']);
  });

  it('uses the counter declaration that wins the cascade', function() {
    const css = 'p { counter-increment: n 5; } p.one { counter-increment: n 1; } p::before { content: counter(n); }';
    expect(run(css, '<p class="one">a</p><p class="one">b</p>')).toStrictEqual(['1', '2']);
  });
});

it('writes processing instructions and declarations back as they were', function() {
  const html = '<?xml version="1.0" encoding="UTF-8"?><?php echo "x"; ?><![if !mso]><p>x</p><![endif]>';
  expect(juice(html)).toBe(html);
});

it('writes processing instructions and short comments back as they were in xmlMode', function() {
  expect(juice('<?xml version="1.0"?><?php if ($a > 1): ?><a><b></b></a>', { xmlMode: true }))
    .toBe('<?xml version="1.0"?><?php if ($a > 1): ?><a><b/></a>');
  expect(juice('<?xml:namespace prefix = o /><o:p></o:p>', { xmlMode: true })).toBe('<?xml:namespace prefix = o /><o:p/>');
  expect(juice('<a><!-->b</a>', { xmlMode: true })).toBe('<a><!---->b</a>');
});

it(':empty does not match an element that only has whitespace', function() {
  expect(juice('<style>td:empty { display: none; }</style><table><tr><td> </td><td><!-- --></td></tr></table>'))
    .toBe('<table><tr><td> </td><td style="display: none;"><!-- --></td></tr></table>');
});

it('skips an insertPreservedExtraCss selector when the document has no elements', function() {
  const options = { extraCss: '@media print { p { color: red; } }', insertPreservedExtraCss: 'p:unknown' };
  expect(juice('text', options)).toBe('text');
  expect(() => juice('<p>x</p>', options)).toThrow(/Unknown pseudo-class/);
});

describe('jQuery positional pseudo-classes', function() {
  const html = '<h1>t</h1><ul><li>a</li><li class="x">b</li><li>c</li><li>d</li></ul>'
    + '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>';

  // The text of each element the selector matches
  const matched = (selector) => Array.from(
    juice.inlineContent(html, `${selector} { color: red; }`).matchAll(/ style="color: red;">([^<]*)/g),
    (match) => match[1]
  ).join(' ');

  it.each([
    ['li:first', 'a'],
    ['li:last', 'd'],
    ['li:eq(1)', 'b'],
    ['li:eq(-1)', 'd'],
    ['li:eq(9)', ''],
    ['li:eq(x)', ''],
    ['li:nth(2)', 'c'],
    ['li:gt(1)', 'c d'],
    ['li:gt(x)', ''],
    ['li:lt(2)', 'a b'],
    ['li:lt(-1)', 'a b c d'],
    ['li:lt(x)', ''],
    ['li:even', 'a c'],
    ['li:odd', 'b d'],
    ['li:even:last', 'c'],
    ['li:not(:first)', 'b c d'],
    ['li:not(:eq(1), .x)', 'a c d'],
    ['li:not(:first, :last)', 'b c'],
    ['li:first.x', ''],
    ['li.x:first', 'b'],
    [':first', 't'],
    ['p:first', ''],
  ])('%s filters the elements that match the selector before it', function(selector, expected) {
    expect(matched(selector)).toBe(expected);
  });

  it.each([
    ['ul li:first', 'a'],
    ['ul > li:last', 'd'],
    ['tr:first td', '1 2'],
    ['tr:last > td:first', '3'],
    ['tr:first td:last', '2'],
    ['tr:odd td:even', '3'],
    ['tr:first > td + td', '2'],
    ['li:first + li', 'b c d'],
    ['li:eq(1) ~ li:last', 'd'],
    ['ul li:lt(3):not(.x)', 'a c'],
    ['ul li:first > b', ''],
  ])('%s works with combinators', function(selector, expected) {
    expect(matched(selector)).toBe(expected);
  });

  it.each([
    ['h1, li:first', 't a'],
    ['li:first, h1', 't a'],
    ['li:first, li:last', 'a d'],
    ['h1, li:first, li:last', 't a d'],
    ['td:last, td:first, td', '1 2 3 4'],
    ['p, p:first', ''],
  ])('%s works in a selector list', function(selector, expected) {
    expect(matched(selector)).toBe(expected);
  });
});

describe('selectors with several descendant combinators', function() {
  const html = '<div class="a"><ul><li class="b"><span><i>1</i></span></li><li><i>2</i></li></ul><i>3</i></div><i>4</i>';

  // The text of each element the selector matches
  const matched = (selector) => Array.from(
    juice.inlineContent(html, `${selector} { color: red; }`).matchAll(/<i style="color: red;">([^<]*)/g),
    (match) => match[1]
  ).join(' ');

  it.each([
    ['.a ul i', '1 2'],
    ['.a .b i', '1'],
    ['.a .b span i', '1'],
    ['div ul > .b i', '1'],
    ['.a > ul li span > i', '1'],
    ['.a li + li i', '2'],
    ['.a .b ~ li i', '2'],
    ['.a ul * i', '1 2'],
    ['.a * * i', '1 2'],
    ['.a * * * i', '1'],
    ['.b .a i', ''],
    ['div div i', ''],
    ['ul .a i', ''],
    ['.a ul li:not(.b) i', '2'],
    ['.a ul li:has(span) i', '1'],
    ['.a ul .b i, .a > i', '1 3'],
    ['.x ul i, .a li i', '1 2'],
    ['.a ul i:first', '1'],
    ['.a ul li:last i', '2'],
    ['.a ul li:eq(0) span i', '1'],
  ])('%s matches the right elements', function(selector, expected) {
    expect(matched(selector)).toBe(expected);
  });
});

describe('style tags with a media attribute', function() {
  it.each([
    'print',
    '(prefers-color-scheme: dark)',
    'only screen and (max-width: 480px)',
  ])('does not inline media="%s"', function(media) {
    const style = `<style media="${media}">p { color: red; }</style>`;

    expect(juice(`${style}<p>a</p>`)).toBe(`${style}<p>a</p>`);
    expect(juice(`${style}<p>a</p>`, { preserveMediaQueries: false })).toBe('<p>a</p>');
    expect(juice(`${style}<p>a</p>`, { removeStyleTags: false })).toBe(`${style}<p>a</p>`);
  });

  it.each(['', 'all', 'screen', 'only screen', 'print, screen'])('inlines media="%s"', function(media) {
    expect(juice(`<style media="${media}">p { color: red; }</style><p>a</p>`)).toBe('<p style="color: red;">a</p>');
  });

  it('keeps their rules when removing inlined selectors', function() {
    const print = '<style media="print">p { color: red; }</style>';

    expect(juice(`<style>p { color: blue; }</style>${print}<p>a</p>`, {
      removeStyleTags: false,
      removeInlinedSelectors: true,
    })).toBe(`${print}<p style="color: blue;">a</p>`);
  });
});

describe('width and height attributes', function() {
  const inline = (tag, value, options) => juice.inlineContent(`<${tag}>`, `${tag} { width: ${value}; height: ${value}; }`, options);

  it('are a plain number of pixels, without the unit', function() {
    for (const tag of ['table', 'td', 'th', 'img']) {
      expect(inline(tag, '100px')).toContain(' width="100" height="100"');
      expect(inline(tag, '12.5px')).toContain(' width="12.5" height="12.5"');
      expect(inline(tag, '0px')).toContain(' width="0" height="0"');
      expect(inline(tag, '100px !important', { preserveImportant: true })).toContain(' width="100" height="100"');
    }
  });

  it('are auto', function() {
    expect(inline('img', 'auto')).toContain(' width="auto" height="auto"');
  });

  it('are a plain percentage on table elements only', function() {
    expect(inline('table', '50%')).toContain(' width="50%" height="50%"');
    expect(inline('td', '12.5%')).toContain(' width="12.5%" height="12.5%"');
    expect(inline('img', '50%')).toBe('<img style="width: 50%; height: 50%;">');
  });

  it('are not set from any other value', function() {
    for (const value of [
      'calc(100% - 10px)', 'min(600px, 100%)', 'max(50px, 10%)', 'clamp(100px, 50%, 600px)', 'fit-content(100px)',
      'var(--auto-width)', '-10px', '+10px', '.5px', '1e2px', '-50%', '+50%', '.5%', '100px 200px', '10em', '100'
    ]) {
      expect(inline('table', value)).toBe(`<table style="width: ${value}; height: ${value};"></table>`);
    }
  });

  it('leave the style as it is', function() {
    const css = 'table { width: calc(100% - 10px); height: max(50px, 10%); } td { width: min(600px, 100%); height: 20px; }';

    expect(juice.inlineContent('<table><tr><td></td></tr></table>', css)).toBe(
      '<table style="width: calc(100% - 10px); height: max(50px, 10%);">' +
      '<tr><td style="width: min(600px, 100%); height: 20px;" height="20"></td></tr></table>'
    );
  });
});

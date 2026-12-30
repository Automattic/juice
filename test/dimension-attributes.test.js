import juice from '../index.js';

describe('case-insensitive width and height attributes', function() {
  const inline = (tag, value) => juice.inlineContent(`<${tag}>`, `${tag} { width: ${value}; height: ${value}; }`);

  it('accepts case-insensitive pixel units without changing the CSS', function() {
    for (const tag of ['table', 'td', 'th', 'img']) {
      expect(inline(tag, '100PX')).toContain('width: 100PX; height: 100PX;" width="100" height="100"');
      expect(inline(tag, '12.5Px')).toContain('width: 12.5Px; height: 12.5Px;" width="12.5" height="12.5"');
    }
  });

  it('accepts a case-insensitive auto keyword without changing the CSS', function() {
    expect(inline('img', 'AuTo')).toBe('<img style="width: AuTo; height: AuTo;" width="auto" height="auto">');
  });
});

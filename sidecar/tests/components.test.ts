import { describe, expect, it } from 'vitest';
import { cleanComponents, type PageComponent } from '../src/components.js';

const component = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'button',
  x: 100,
  y: 2000,
  width: 120,
  height: 40,
  tag: 'a',
  text: 'Get started',
  alike: 1,
  style: { radius: 8, padding: [8, 16, 8, 16], background: '#111111', color: '#ffffff', fontSize: 14, fontWeight: 500, fontFamily: 'Inter' },
  ...over,
});

describe('cleanComponents', () => {
  it('is empty for junk', () => {
    expect(cleanComponents(undefined)).toEqual([]);
    expect(cleanComponents('x')).toEqual([]);
    expect(cleanComponents([null, 3, {}])).toEqual([]);
  });

  it('keeps a well-formed component as it is', () => {
    expect(cleanComponents([component()])).toEqual([component()] as unknown as PageComponent[]);
  });

  it('drops a kind it does not know and a box with no size', () => {
    const kept = cleanComponents([component({ kind: 'carousel' }), component({ width: 0 }), component({ y: -4 }), component({ kind: 'pricing-card' })]);
    expect(kept.map((c) => c.kind)).toEqual(['pricing-card']);
  });

  it('rounds lengths', () => {
    const [c] = cleanComponents([component({ x: 10.4, width: 99.6 })]);
    expect([c.x, c.width]).toEqual([10, 100]);
  });

  it('leaves out colours that are not hex, and cleans the font name', () => {
    const [c] = cleanComponents([
      component({ style: { radius: 4, padding: [1, 2, 3, 4], background: 'url(javascript:1)', color: '#abcdef80', border: 'red', fontSize: 16, fontWeight: 700, fontFamily: '<b>Inter</b>' } }),
    ]);
    expect(c.style).toEqual({ radius: 4, padding: [1, 2, 3, 4], color: '#abcdef80', fontSize: 16, fontWeight: 700, fontFamily: 'bInterb' });
  });

  it('fills in a missing style, tag and count', () => {
    const [c] = cleanComponents([component({ style: undefined, tag: 'DIV onclick', alike: 0 })]);
    expect(c.tag).toBe('div');
    expect(c.alike).toBe(1);
    expect(c.style).toEqual({ radius: 0, padding: [0, 0, 0, 0], fontSize: 0, fontWeight: 400 });
  });

  it('keeps a border with its width', () => {
    const [c] = cleanComponents([component({ style: { radius: 0, padding: [0, 0, 0, 0], border: '#dddddd', borderWidth: 2, shadow: true, fontSize: 14, fontWeight: 400 } })]);
    expect(c.style.border).toBe('#dddddd');
    expect(c.style.borderWidth).toBe(2);
    expect(c.style.shadow).toBe(true);
  });

  it('shortens long text and stops at forty components', () => {
    const many = cleanComponents(Array.from({ length: 60 }, () => component({ text: 'x'.repeat(500) })));
    expect(many).toHaveLength(40);
    expect(many[0].text).toHaveLength(200);
  });
});

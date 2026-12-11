import { describe, expect, it } from 'vitest';
import { buildTokens, type TokenSignals } from '../src/tokens.js';

const signals = (over: Partial<TokenSignals> = {}): TokenSignals => ({
  text: [],
  background: [],
  action: [],
  border: [],
  type: [],
  spacing: [],
  radii: [],
  shadows: [],
  variables: [],
  hex: {},
  ...over,
});

const style = (over: Partial<TokenSignals['type'][number]> = {}): TokenSignals['type'][number] => ({
  size: 16, weight: 400, lineHeight: 24, family: 'Inter', letterSpacing: 0, chars: 1000, tags: [['p', 1000]], ...over,
}); // prettier-ignore

describe('buildTokens', () => {
  it('is nothing for junk or an empty page', () => {
    expect(buildTokens(undefined)).toBeNull();
    expect(buildTokens({})).toBeNull();
    expect(buildTokens(signals())).toBeNull();
  });

  describe('colours', () => {
    it('gives each colour its share, largest first, as hex', () => {
      const tokens = buildTokens(
        signals({
          text: [['rgb(0, 0, 0)', 900], ['rgb(100, 100, 100)', 100]],
          hex: { 'rgb(0, 0, 0)': '#000000', 'rgb(100, 100, 100)': '#646464' },
        }),
      ); // prettier-ignore
      expect(tokens?.colors.text).toEqual([
        { color: '#000000', share: 0.9 },
        { color: '#646464', share: 0.1 },
      ]);
    });

    it('counts two notations of one colour as one', () => {
      const tokens = buildTokens(
        signals({
          background: [['rgb(255, 255, 255)', 600], ['oklch(1 0 0)', 400]],
          hex: { 'rgb(255, 255, 255)': '#ffffff', 'oklch(1 0 0)': '#ffffff' },
        }),
      ); // prettier-ignore
      expect(tokens?.colors.background).toEqual([{ color: '#ffffff', share: 1 }]);
    });

    it('drops a colour that is barely used, and one with no hex', () => {
      const tokens = buildTokens(
        signals({
          text: [['a', 995], ['b', 5], ['c', 500]],
          hex: { a: '#111111', b: '#222222', c: 'javascript:alert(1)' },
        }),
      ); // prettier-ignore
      expect(tokens?.colors.text.map((c) => c.color)).toEqual(['#111111']);
    });

    it('keeps a see-through colour with its eight digits', () => {
      const tokens = buildTokens(signals({ border: [['rgba(255, 255, 255, 0.1)', 12]], text: [['x', 1]], hex: { 'rgba(255, 255, 255, 0.1)': '#ffffff1a', x: '#000000' } }));
      expect(tokens?.colors.border).toEqual([{ color: '#ffffff1a', share: 1 }]);
    });
  });

  describe('type', () => {
    it('lists styles largest first, named by where they are most used', () => {
      const tokens = buildTokens(
        signals({
          type: [
            style(),
            style({ size: 14, lineHeight: 0, chars: 300, tags: [['a', 200], ['li', 100]] }),
            style({ size: 64, weight: 700, lineHeight: 70, letterSpacing: -1.28, chars: 40, tags: [['h1', 40]] }),
          ],
        }),
      ); // prettier-ignore
      expect(tokens?.type).toEqual([
        { size: 64, weight: 700, lineHeight: 70, family: 'Inter', letterSpacing: -1.28, use: 'h1', share: 0.03 },
        { size: 16, weight: 400, lineHeight: 24, family: 'Inter', use: 'p', share: 0.746 },
        { size: 14, weight: 400, family: 'Inter', use: 'a', share: 0.224 },
      ]);
    });

    it('keeps a main heading however short, and drops other one-off styles', () => {
      const tokens = buildTokens(
        signals({
          type: [
            style({ chars: 10000 }),
            style({ size: 80, chars: 12, tags: [['h1', 12]] }),
            style({ size: 11, chars: 12, tags: [['other', 12]] }),
          ],
        }),
      );
      expect(tokens?.type.map((t) => t.size)).toEqual([80, 16]);
    });
  });

  describe('spacing', () => {
    it('lists values used three times or more, smallest first', () => {
      const tokens = buildTokens(signals({ spacing: [[32, 10], [8, 40], [13, 2], [16, 30]] })); // prettier-ignore
      expect(tokens?.spacing.values).toEqual([
        { value: 8, count: 40 },
        { value: 16, count: 30 },
        { value: 32, count: 10 },
      ]);
    });

    it('names the unit most values are multiples of', () => {
      expect(buildTokens(signals({ spacing: [[8, 40], [16, 30], [32, 10], [24, 9]] }))?.spacing.base).toBe(8); // prettier-ignore
      expect(buildTokens(signals({ spacing: [[4, 40], [12, 30], [6, 5], [20, 10], [8, 9]] }))?.spacing.base).toBe(4); // prettier-ignore
      expect(buildTokens(signals({ spacing: [[5, 40], [13, 30], [17, 10], [8, 9]] }))?.spacing.base).toBeUndefined(); // prettier-ignore
    });
  });

  it('lists corner radii used more than once, and the most used shadows', () => {
    const tokens = buildTokens(
      signals({
        radii: [[9999, 12], [8, 30], [3, 1], [4, 6]],
        shadows: [['rgba(0, 0, 0, 0.1) 0px 1px 2px 0px', 9], ['x'.repeat(300), 20]],
      }),
    ); // prettier-ignore
    expect(tokens?.radii).toEqual([
      { value: 4, count: 6 },
      { value: 8, count: 30 },
      { value: 9999, count: 12 },
    ]);
    expect(tokens?.shadows).toEqual([{ value: 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px', count: 9 }]);
  });

  it('drops the see-through layers frameworks add to a shadow', () => {
    const empty = 'rgba(0, 0, 0, 0) 0px 0px 0px 0px';
    const tokens = buildTokens(
      signals({
        shadows: [
          [`${empty}, ${empty}, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px`, 5],
          ['rgba(0, 0, 0, 0.05) 0px 1px 2px 0px', 2],
          [`${empty}, ${empty}`, 40],
        ],
        text: [['x', 1]],
        hex: { x: '#000000' },
      }),
    );
    expect(tokens?.shadows).toEqual([{ value: 'rgba(0, 0, 0, 0.05) 0px 1px 2px 0px', count: 7 }]);
  });

  it("keeps the site's variables by name, with colours as hex", () => {
    const tokens = buildTokens(
      signals({
        variables: [
          ['--color-primary', 'oklch(0.6 0.2 250)'],
          ['--radius', '0.5rem'],
          ['not-a-variable', 'x'],
          ['--evil', '<script>'.repeat(40)],
        ],
        hex: { 'oklch(0.6 0.2 250)': '#2b7fff' },
      }),
    );
    expect(tokens?.variables).toEqual([
      { name: '--color-primary', value: 'oklch(0.6 0.2 250)', color: '#2b7fff' },
      { name: '--radius', value: '0.5rem' },
    ]);
  });
});

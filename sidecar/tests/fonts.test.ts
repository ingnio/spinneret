import { describe, it, expect } from 'vitest';
import { brotliCompressSync } from 'node:zlib';
import { buildFonts, cleanFontSignals, parseFontFaces, readFontFile, tidyFamily, type FontSignals } from '../src/fonts.js';

/** A `name` table holding the given strings by their number, as Windows English. */
function nameTable(strings: Record<number, string>): Buffer {
  const entries = Object.entries(strings);
  const records = Buffer.alloc(6 + entries.length * 12);
  records.writeUInt16BE(entries.length, 2);
  records.writeUInt16BE(records.length, 4);
  const texts: Buffer[] = [];
  let offset = 0;
  entries.forEach(([id, text], i) => {
    const bytes = Buffer.from(text, 'utf16le').swap16();
    const at = 6 + i * 12;
    records.writeUInt16BE(3, at);
    records.writeUInt16BE(1, at + 2);
    records.writeUInt16BE(0x409, at + 4);
    records.writeUInt16BE(Number(id), at + 6);
    records.writeUInt16BE(bytes.length, at + 8);
    records.writeUInt16BE(offset, at + 10);
    offset += bytes.length;
    texts.push(bytes);
  });
  return Buffer.concat([records, ...texts]);
}

function os2Table(vendor: string): Buffer {
  const table = Buffer.alloc(64);
  table.write(vendor, 58, 'latin1');
  return table;
}

function fvarTable(axes: [tag: string, min: number, max: number][]): Buffer {
  const table = Buffer.alloc(16 + axes.length * 20);
  table.writeUInt16BE(16, 4);
  table.writeUInt16BE(axes.length, 8);
  table.writeUInt16BE(20, 10);
  axes.forEach(([tag, min, max], i) => {
    const at = 16 + i * 20;
    table.write(tag, at, 'latin1');
    table.writeInt32BE(min * 65536, at + 4);
    table.writeInt32BE(min * 65536, at + 8);
    table.writeInt32BE(max * 65536, at + 12);
  });
  return table;
}

/** A WOFF2 file holding just these tables. `known` gives each its number in the format's list. */
function woff2(tables: { index: number; data: Buffer }[]): Buffer {
  const directory = Buffer.concat(
    tables.map(({ index, data }) => {
      // Lengths under 128 * 128 here: two bytes, the first flagged as continued
      const length = data.length < 128 ? [data.length] : [0x80 | (data.length >> 7), data.length & 0x7f];
      return Buffer.from([index, ...length]);
    }),
  );
  const packed = brotliCompressSync(Buffer.concat(tables.map((t) => t.data)));
  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(tables.length, 12);
  header.writeUInt32BE(packed.length, 20);
  return Buffer.concat([header, directory, packed]);
}

/** A bare TrueType file holding just these tables. */
function ttf(tables: { tag: string; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(12 + tables.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tables.length, 4);
  let offset = header.length;
  tables.forEach(({ tag, data }, i) => {
    const at = 12 + i * 16;
    header.write(tag, at, 'latin1');
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...tables.map((t) => t.data)]);
}

const INTER = woff2([
  { index: 5, data: nameTable({ 1: 'Inter SemiBold', 16: 'Inter', 8: 'RSMS' }) },
  { index: 6, data: os2Table('RSMS') },
  { index: 47, data: fvarTable([['wght', 100, 900], ['opsz', 14, 32]]) },
]);

describe('readFontFile', () => {
  it('reads the family, its maker and its axes from a WOFF2 file', () => {
    expect(readFontFile(INTER)).toEqual({
      name: 'Inter',
      maker: 'RSMS',
      vendor: 'RSMS',
      axes: [{ tag: 'wght', min: 100, max: 900 }, { tag: 'opsz', min: 14, max: 32 }],
    });
  });

  it('reads a bare TrueType file, and takes the plain family name when there is no other', () => {
    const file = ttf([{ tag: 'name', data: nameTable({ 1: 'Söhne', 9: 'Kris Sowersby' }) }, { tag: 'OS/2', data: os2Table('NONE') }]);
    expect(readFontFile(file)).toEqual({ name: 'Söhne', maker: 'Kris Sowersby' });
  });

  it('is null for what is not a font, or is cut short', () => {
    expect(readFontFile(Buffer.from('<!doctype html><html><body>Not found</body></html> and some more text'))).toBeNull();
    expect(readFontFile(INTER.subarray(0, 60))).toBeNull();
    expect(readFontFile(Buffer.alloc(4))).toBeNull();
  });
});

describe('parseFontFaces', () => {
  it('reads each rule and makes its addresses absolute', () => {
    const css = `
      @font-face { font-family: "Inter"; font-weight: 100 900; font-display: swap; src: url(/fonts/inter.woff2) format("woff2"); }
      @font-face{font-family:'Tiempos';font-style:italic;font-weight:400;src:url("../f/tiempos-italic.woff2") format("woff2"),url('tiempos.woff')}
      .hero { font-family: Inter }`;
    expect(parseFontFaces(css, 'https://example.com/css/site.css')).toEqual([
      { family: 'Inter', weight: '100 900', display: 'swap', urls: ['https://example.com/fonts/inter.woff2'], embedded: false },
      { family: 'Tiempos', weight: '400', style: 'italic', urls: ['https://example.com/f/tiempos-italic.woff2', 'https://example.com/css/tiempos.woff'], embedded: false },
    ]);
  });

  it('notes a file written into the stylesheet, semicolons and all', () => {
    const css = '@font-face { src: url(data:font/woff2;base64,d09GMgAB) format("woff2"); font-family: Icons; font-weight: 400 }';
    expect(parseFontFaces(css, 'https://example.com/')).toEqual([{ family: 'Icons', weight: '400', urls: [], embedded: true }]);
  });
});

describe('tidyFamily', () => {
  it('undoes what build tools do to a name', () => {
    expect(tidyFamily('__Inter_d65c78')).toBe('Inter');
    expect(tidyFamily('__Geist_Mono_Fallback_3a0388')).toBe('Geist Mono Fallback');
    expect(tidyFamily('"Helvetica Neue"')).toBe('Helvetica Neue');
  });
});

describe('buildFonts', () => {
  const signals: FontSignals = {
    used: [
      { family: '__Inter_d65c78', loaded: true, weights: [400, 600], italic: false, chars: 9000, headingChars: 0 },
      { family: 'Tiempos', loaded: true, weights: [500], italic: true, chars: 900, headingChars: 900 },
      { family: 'ui-monospace', loaded: false, weights: [400], italic: false, chars: 100, headingChars: 0 },
    ],
    inlineCss: '@font-face { font-family: Tiempos; src: url(https://use.typekit.net/af/tiempos.woff2) }',
    base: 'https://example.com/',
  };
  const observed = {
    stylesheets: [
      {
        url: 'https://example.com/_next/static/css/app.css',
        text: `@font-face { font-family: __Inter_d65c78; font-weight: 100 900; font-display: swap; src: url(/_next/static/media/inter.woff2) }
               @font-face { font-family: __Inter_Fallback_d65c78; src: local("Arial") }
               @font-face { font-family: Unused; src: url(/fonts/unused.woff2) }`,
      },
    ],
    files: [
      { url: 'https://example.com/_next/static/media/inter.woff2', bytes: 48_000, type: 'font/woff2', body: INTER },
      { url: 'https://use.typekit.net/af/tiempos.woff2', bytes: 30_000, type: 'font/woff2', body: null },
    ],
  };

  it('puts the page, the files and what the files say together, most used first', () => {
    expect(buildFonts(signals, observed, 'https://www.example.com/pricing')).toEqual([
      {
        family: 'Inter',
        maker: 'RSMS',
        vendor: 'RSMS',
        source: 'self-hosted',
        weights: [400, 600],
        italic: false,
        variable: true,
        axes: [{ tag: 'wght', min: 100, max: 900 }, { tag: 'opsz', min: 14, max: 32 }],
        formats: ['woff2'],
        files: 1,
        bytes: 48_000,
        display: 'swap',
        share: 0.9,
        roles: ['body'],
      },
      {
        family: 'Tiempos',
        source: 'Adobe Fonts',
        host: 'use.typekit.net',
        weights: [500],
        italic: true,
        variable: false,
        formats: ['woff2'],
        files: 1,
        bytes: 30_000,
        share: 0.09,
        roles: ['heading'],
      },
      { family: 'ui-monospace', source: 'system', weights: [400], italic: false, variable: false, formats: [], files: 0, bytes: 0, share: 0.01, roles: [] },
    ]);
  });

  it('gives the name the file states when the page calls the font something else', () => {
    const fonts = buildFonts(
      { used: [{ family: 'Brand Sans', loaded: true, weights: [400], italic: false, chars: 10, headingChars: 0 }], inlineCss: '@font-face { font-family: "Brand Sans"; src: url(/b.woff2) }', base: 'https://example.com/' },
      { files: [{ url: 'https://example.com/b.woff2', bytes: 1, type: '', body: INTER }] },
      'https://example.com/',
    );
    expect(fonts[0]).toMatchObject({ family: 'Brand Sans', name: 'Inter', source: 'self-hosted' });
  });

  it('files a font no stylesheet accounts for under the name it states', () => {
    const fonts = buildFonts(null, { files: [{ url: 'https://cdn.other.net/x.woff2', bytes: 5, type: 'font/woff2', body: INTER }] }, 'https://example.com/');
    expect(fonts).toMatchObject([{ family: 'Inter', source: 'another host', host: 'cdn.other.net', files: 1, share: 0 }]);
  });

  it('is empty when nothing was learned', () => {
    expect(buildFonts(null, {}, 'https://example.com/')).toEqual([]);
  });
});

describe('cleanFontSignals', () => {
  it('drops what is not a count of text', () => {
    expect(cleanFontSignals({})).toBeNull();
    expect(cleanFontSignals({ used: [{ family: 'Inter', chars: 5, weights: [400, 'x'] }, { family: '', chars: 1 }, null] })).toEqual({
      used: [{ family: 'Inter', loaded: false, weights: [400], italic: false, chars: 5, headingChars: 0 }],
      inlineCss: '',
      base: '',
    });
  });
});

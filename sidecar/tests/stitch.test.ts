import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { captureScreens, measureEmpty, screenRegion, stitchImages, type ScreenState } from '../src/stitch.js';

const at = (scrollTop: number, pageHeight = 2000): ScreenState => ({ scrollTop, pageHeight, viewportHeight: 800 });

describe('screenRegion', () => {
  it('keeps a whole screen when the page scrolled where it was asked', () => {
    expect(screenRegion(800, at(800), 2000)).toEqual({ cropTop: 0, height: 800 });
  });

  it('keeps only the new rows of the last screen', () => {
    expect(screenRegion(1600, at(1200), 2000)).toEqual({ cropTop: 400, height: 400 });
  });

  it('keeps only as much as the page is tall', () => {
    expect(screenRegion(0, at(0, 500), 500)).toEqual({ cropTop: 0, height: 500 });
  });

  it('is null when the page did not scroll far enough to show the rows', () => {
    expect(screenRegion(800, at(0), 2000)).toBeNull();
  });

  it('is null past the end of the page', () => {
    expect(screenRegion(2000, at(1200), 2000)).toBeNull();
  });
});

describe('screenRegion inside an element', () => {
  const inside = (scrollTop: number): ScreenState => ({ scrollTop, pageHeight: 2000, viewportHeight: 800, frameTop: 100, frameHeight: 700, inner: true });

  it('keeps the rows of the element, not of the whole shot', () => {
    expect(screenRegion(0, inside(0), 2000)).toEqual({ cropTop: 100, height: 700 });
    expect(screenRegion(1400, inside(1300), 2000)).toEqual({ cropTop: 200, height: 600 });
  });

  it('is null when the element did not scroll far enough', () => {
    expect(screenRegion(700, inside(0), 2000)).toBeNull();
  });
})

describe('measureEmpty', () => {
  const page = async (bands: [height: number, flat: boolean][]) => {
    const width = 96;
    const rows = bands.flatMap(([height, flat]) => Array.from({ length: height }, () => flat));
    const pixels = Buffer.alloc(width * rows.length * 3);
    rows.forEach((flat, y) => {
      for (let x = 0; x < width; x++) pixels.fill(flat ? 250 : (x * 37 + y * 11) % 256, (y * width + x) * 3, (y * width + x) * 3 + 3);
    });
    return sharp(pixels, { raw: { width, height: rows.length, channels: 3 } }).png().toBuffer();
  };

  it('is the longest bare stretch as a share of the page', async () => {
    const result = await measureEmpty(await page([[400, false], [2400, true], [400, false], [800, true]]));
    expect(result.height).toBe(4000);
    expect(result.share).toBeGreaterThan(0.57);
    expect(result.share).toBeLessThan(0.63);
  });

  it('is nothing for a page drawn all the way down', async () => {
    expect((await measureEmpty(await page([[1600, false]]))).share).toBeLessThan(0.05);
  });
})

describe('captureScreens', () => {
  const fakePage = (heightAt: (step: number) => number, scrolls = true) => {
    let step = 0;
    return {
      evaluate: async (_fn: unknown, arg: unknown) => {
        const { top } = arg as { top: number };
        const pageHeight = heightAt(step++);
        return { scrollTop: scrolls ? Math.min(top, pageHeight - 800) : 0, pageHeight, viewportHeight: 800 } as never;
      },
      screenshot: async () => Buffer.from('screen'),
    };
  };

  it('covers the page from top to bottom', async () => {
    const result = await captureScreens(fakePage(() => 2000));
    expect(result?.height).toBe(2000);
    expect(result?.tiles.map((t) => t.top)).toEqual([0, 800, 1600]);
  });

  it('follows a page that grows while it is scrolled', async () => {
    const result = await captureScreens(fakePage((step) => (step === 0 ? 1000 : 2400)));
    expect(result?.height).toBe(2400);
    expect(result?.tiles.map((t) => [t.top, t.cropTop, t.height])).toEqual([[0, 0, 800], [800, 0, 800], [1600, 0, 800]]);
  });

  it('stops at the height limit', async () => {
    const result = await captureScreens(fakePage(() => 100_000), { pauseMs: 0, maxHeightPx: 2000, minHeightShare: 0.9 });
    expect(result?.height).toBe(2000);
  });

  it('joins what scrolls inside an element between what the page keeps above and below it', async () => {
    const page = {
      evaluate: async (_fn: unknown, arg: unknown) => {
        const { top } = arg as { top: number };
        return { scrollTop: Math.min(top, 1500 - 600), pageHeight: 1500, viewportHeight: 800, frameTop: 120, frameHeight: 600, inner: true } as never;
      },
      screenshot: async () => Buffer.from('screen'),
    };
    const result = await captureScreens(page);
    expect(result?.tiles.map((t) => [t.top, t.cropTop, t.height])).toEqual([
      [0, 0, 120],
      [120, 120, 600],
      [720, 120, 600],
      [1320, 420, 300],
      [1620, 720, 80],
    ]);
    expect(result?.height).toBe(1700);
  });

  it('keeps only the columns that scroll after the first screen when something stays put beside them', async () => {
    const page = {
      evaluate: async (_fn: unknown, arg: unknown) => {
        const { top } = arg as { top: number };
        return { scrollTop: Math.min(top, 800), pageHeight: 1600, viewportHeight: 800, frameTop: 0, frameHeight: 800, frameLeft: 240, frameWidth: 1040, inner: true } as never;
      },
      screenshot: async () => Buffer.from('screen'),
    };
    const result = await captureScreens(page);
    expect(result?.tiles.map((t) => [t.top, t.left, t.width])).toEqual([[0, undefined, undefined], [800, 240, 1040]]);
  });

  it('gives up when the page will not scroll', async () => {
    expect(await captureScreens(fakePage(() => 2000, false))).toBeNull();
  });

  it('gives up on a page it cannot run code in', async () => {
    expect(await captureScreens({ screenshot: async () => Buffer.from('screen') })).toBeNull();
  });
});

describe('stitchImages', () => {
  const solid = (colour: string, height = 80) =>
    sharp({ create: { width: 40, height, channels: 3, background: colour } }).png().toBuffer();
  const pixel = async (image: Buffer, y: number) => {
    const { data } = await sharp(image).extract({ left: 0, top: y, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    return [data[0], data[1], data[2]];
  };

  it('stacks the kept rows of each shot', async () => {
    const [red, green, blue] = await Promise.all([solid('#ff0000'), solid('#00ff00'), solid('#0000ff')]);
    const image = await stitchImages(
      [
        { input: red, top: 0, cropTop: 0, height: 80 },
        { input: green, top: 80, cropTop: 0, height: 80 },
        { input: blue, top: 160, cropTop: 40, height: 40 },
      ],
      { viewportHeight: 80, height: 200 },
    );

    const meta = await sharp(image).metadata();
    expect([meta.width, meta.height]).toEqual([40, 200]);
    expect(await pixel(image, 79)).toEqual([255, 0, 0]);
    expect(await pixel(image, 80)).toEqual([0, 255, 0]);
    expect(await pixel(image, 160)).toEqual([0, 0, 255]);
    expect(await pixel(image, 199)).toEqual([0, 0, 255]);
  });

  it('works in device pixels when shots are sharper than the page', async () => {
    const [red, green] = await Promise.all([solid('#ff0000', 160), solid('#00ff00', 160)]);
    const image = await stitchImages(
      [
        { input: red, top: 0, cropTop: 0, height: 80 },
        { input: green, top: 80, cropTop: 0, height: 80 },
      ],
      { viewportHeight: 80, height: 160 },
    );

    expect((await sharp(image).metadata()).height).toBe(320);
    expect(await pixel(image, 159)).toEqual([255, 0, 0]);
    expect(await pixel(image, 160)).toEqual([0, 255, 0]);
  });
});

import { describe, it, expect } from 'vitest';
import { passGates, type GateState } from '../src/gates.js';

const OPTS = { maxWaitMs: 2000, pollMs: 500, settleMs: 100, maxPresses: 2, sheetWaitMs: 1000 };

/** A page that answers with each state in turn, then the last one for good. */
function fakePage(states: (GateState | Error)[]) {
  const asked: boolean[] = [];
  const slept: number[] = [];
  let i = 0;
  return {
    asked,
    slept,
    sleep: async (ms: number) => {
      slept.push(ms);
    },
    page: {
      evaluate: async (_fn: unknown, arg: unknown) => {
        asked.push((arg as { press: boolean }).press);
        const state = states[Math.min(i++, states.length - 1)];
        if (state instanceof Error) throw state;
        return state as never;
      },
    },
  };
}

const clear: GateState = { loading: false, enter: null, cover: null };
const loading: GateState = { loading: true, enter: null, cover: 'Loading' };

describe('passGates', () => {
  it('does nothing on a page with nothing in front of it', async () => {
    const { page, asked, slept, sleep } = fakePage([clear]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 0, entered: [], timedOut: false });
    expect(asked).toEqual([false]);
    expect(slept).toEqual([]);
  });

  it('waits for a loading screen to go, then lets the page arrive', async () => {
    const { page, slept, sleep } = fakePage([loading, loading, clear]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 1000, entered: [], timedOut: false });
    expect(slept).toEqual([500, 500, 100]);
  });

  it('waits while a sheet in front keeps changing what it says, though nothing calls it loading', async () => {
    const sheet = (text: string): GateState => ({ loading: false, enter: null, cover: text });
    const { page, sleep } = fakePage([sheet('052'), sheet('089'), sheet('100'), { loading: false, enter: 'Enter', cover: '100 Enter' }, { loading: false, enter: 'Enter', cover: '100 Enter' }, clear]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 1500, entered: ['Enter'], timedOut: false });
  });

  it('watches a sheet that says the same thing for a while, then leaves it', async () => {
    const still: GateState = { loading: false, enter: null, cover: 'A film by someone' };
    const { page, asked, sleep } = fakePage([still]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 1500, entered: [], timedOut: false });
    expect(asked).toEqual([false, false, false, false]);
  });

  it('presses a way in that a quiet sheet shows late', async () => {
    const still: GateState = { loading: false, enter: null, cover: 'A studio' };
    const ready: GateState = { loading: false, enter: 'Enter studio', cover: 'A studio' };
    const { page, sleep } = fakePage([still, still, ready, ready, clear]);
    expect(await passGates(page, OPTS, sleep)).toMatchObject({ entered: ['Enter studio'], timedOut: false });
  });

  it('does not watch what is in front once a way in has been pressed', async () => {
    const ready: GateState = { loading: false, enter: 'Enter', cover: 'Enter' };
    const after: GateState = { loading: false, enter: null, cover: 'A film by someone' };
    const { page, asked, sleep } = fakePage([ready, ready, after]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 0, entered: ['Enter'], timedOut: false });
    expect(asked).toEqual([false, true, false]);
  });

  it('gives up on a loading screen that stays', async () => {
    const { page, sleep } = fakePage([loading]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 2000, entered: [], timedOut: true });
  });

  it('presses the way in once the loading is done', async () => {
    const enter: GateState = { loading: false, enter: 'Enter studio', cover: 'Enter studio' };
    const { page, asked, sleep } = fakePage([loading, enter, enter, clear]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 500, entered: ['Enter studio'], timedOut: false });
    // Looked, looked, pressed, looked again
    expect(asked).toEqual([false, false, true, false]);
  });

  it('presses a second way in, and no more than that', async () => {
    const sound: GateState = { loading: false, enter: 'Without sound', cover: null };
    const enter: GateState = { loading: false, enter: 'Enter', cover: null };
    const { page, sleep } = fakePage([sound, sound, enter, enter, enter]);
    expect((await passGates(page, OPTS, sleep)).entered).toEqual(['Without sound', 'Enter']);
  });

  it('counts a press that took the page elsewhere, and carries on', async () => {
    const enter: GateState = { loading: false, enter: 'Enter', cover: null };
    const { page, sleep } = fakePage([enter, new Error('Execution context was destroyed'), new Error('Execution context was destroyed'), clear]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 0, entered: ['Enter'], timedOut: false });
  });

  it('leaves a page that will not answer', async () => {
    const { page, sleep } = fakePage([new Error('Target closed')]);
    expect(await passGates(page, OPTS, sleep)).toEqual({ waitedMs: 0, entered: [], timedOut: false });
    expect(await passGates({}, OPTS, sleep)).toEqual({ waitedMs: 0, entered: [], timedOut: false });
  });
});

import type { HingeState, ReservedRegion } from '@altuu/attachment-bridge';

import { deriveDuoLayout } from './duoLayout';

const fold = (active: boolean): ReservedRegion => ({
  kind: 'division',
  active,
  frame: { x: 380, y: 0, width: 8, height: 800 },
});

const hinge = (status: HingeState['status']): HingeState => ({ status });

const camera: ReservedRegion = {
  kind: 'occlusion',
  active: true,
  frame: { x: 0, y: 0, width: 40, height: 40 },
};

describe('deriveDuoLayout', () => {
  it('is not foldable without a hinge, whatever the regions are', () => {
    const layout = deriveDuoLayout([camera], { width: 390, height: 844 }, null);

    expect(layout.isFoldable).toBe(false);
    expect(layout.sideBar).toBe(false);
    expect(layout.display).toBe('other');
  });

  it('ignores a status-bar-high camera occlusion on a regular iPhone', () => {
    const statusBarHigh: ReservedRegion = {
      kind: 'occlusion',
      active: true,
      frame: { x: 0, y: 0, width: 440, height: 62 },
    };

    for (const window of [
      { width: 440, height: 956 },
      { width: 956, height: 440 },
    ]) {
      expect(deriveDuoLayout([statusBarHigh], window, null)).toMatchObject({
        isFoldable: false,
        sideBar: false,
      });
    }
  });

  it('shows the outer display while the hinge is closed', () => {
    const strip: ReservedRegion = {
      kind: 'occlusion',
      active: true,
      frame: { x: 382, y: 0, width: 84, height: 174 },
    };

    expect(
      deriveDuoLayout(
        [camera, strip],
        { width: 466, height: 678 },
        hinge('closed'),
      ),
    ).toMatchObject({ isFoldable: true, display: 'outer', sideBar: true });
  });

  it('puts the side bar on the outer display in any orientation', () => {
    expect(
      deriveDuoLayout(
        [fold(false)],
        { width: 390, height: 844 },
        hinge('closed'),
      ),
    ).toMatchObject({ display: 'outer', sideBar: true, foldFrame: null });
    expect(
      deriveDuoLayout(
        [fold(false)],
        { width: 844, height: 390 },
        hinge('closed'),
      ),
    ).toMatchObject({ display: 'outer', sideBar: true });
  });

  it('shows the inner display while the hinge is open, whatever the window size', () => {
    for (const status of ['partiallyOpen', 'fullyOpen'] as const) {
      expect(
        deriveDuoLayout([], { width: 466, height: 678 }, hinge(status)),
      ).toMatchObject({ isFoldable: true, display: 'inner' });
    }
  });

  it('keeps horizontal bars on the inner display in portrait', () => {
    expect(
      deriveDuoLayout(
        [fold(false)],
        { width: 700, height: 900 },
        hinge('fullyOpen'),
      ),
    ).toMatchObject({ display: 'inner', sideBar: false });
  });

  it('uses the side bar on the inner display in landscape', () => {
    expect(
      deriveDuoLayout(
        [fold(false)],
        { width: 900, height: 700 },
        hinge('fullyOpen'),
      ),
    ).toMatchObject({ display: 'inner', sideBar: true });
  });

  it('falls back to the window size when the hinge status is unknown', () => {
    expect(
      deriveDuoLayout([], { width: 466, height: 678 }, hinge('unknown')),
    ).toMatchObject({ isFoldable: true, display: 'outer' });
    expect(
      deriveDuoLayout([], { width: 700, height: 900 }, hinge('unknown')),
    ).toMatchObject({ isFoldable: true, display: 'inner' });
  });

  it('puts the bar on the status side and clear of the camera block', () => {
    const block = (x: number, y: number): ReservedRegion => ({
      kind: 'occlusion',
      active: true,
      frame: { x, y, width: 84, height: 82 },
    });
    const window = { width: 678, height: 466 };

    expect(
      deriveDuoLayout([camera, block(0, 0)], window, hinge('closed')),
    ).toMatchObject({
      barEdge: 'left',
      barWidth: 84,
      barClearance: { top: 90, bottom: 0 },
    });
    expect(
      deriveDuoLayout([camera, block(594, 384)], window, hinge('closed')),
    ).toMatchObject({
      barEdge: 'right',
      barClearance: { top: 0, bottom: 90 },
    });
  });

  it('exposes the active fold and its axis', () => {
    const layout = deriveDuoLayout(
      [fold(true), camera],
      { width: 800, height: 700 },
      hinge('partiallyOpen'),
    );

    expect(layout.foldFrame).toEqual({ x: 380, y: 0, width: 8, height: 800 });
    expect(layout.foldAxis).toBe('vertical');
    expect(
      deriveDuoLayout(
        [{ ...fold(true), frame: { x: 0, y: 380, width: 800, height: 8 } }],
        { width: 700, height: 800 },
        hinge('partiallyOpen'),
      ).foldAxis,
    ).toBe('horizontal');
  });
});

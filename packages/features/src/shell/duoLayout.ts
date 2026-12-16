import type { HingeState, ReservedRegion } from '@altuu/attachment-bridge';
import { NOT_FOLDABLE, type DuoLayout } from '@altuu/ui';

/**
 * Shortest window side from which the iPhone Duo inner display is assumed when the hinge
 * status cannot say (`unknown`); the outer display is a phone-sized screen below it.
 */
export const INNER_DISPLAY_MIN_SHORT_SIDE = 500;

/** Camera cut-outs are about 37 pt thick; the outer display's status strip is 84. */
const MIN_STATUS_STRIP_THICKNESS = 60;

/**
 * The status area sits in a block at one corner and the bar shares that edge, so the bar
 * goes on that side and stays clear of the block. Rotating the device moves the block.
 */
function barPlacement(
  strip: ReservedRegion['frame'] | undefined,
  window: { width: number; height: number },
): Pick<DuoLayout, 'barEdge' | 'barWidth' | 'barClearance'> {
  if (!strip) {
    const { barEdge, barWidth, barClearance } = NOT_FOLDABLE;

    return { barEdge, barWidth, barClearance };
  }

  const onLeft = strip.x <= 1;
  const atTop = strip.y + strip.height / 2 < window.height / 2;
  const tall = strip.height > window.height * 0.5;
  const clearance =
    tall || strip.width >= window.width * 0.5
      ? 0
      : atTop
        ? strip.y + strip.height + 8
        : window.height - strip.y + 8;

  return {
    barEdge: onLeft ? 'left' : 'right',
    barWidth: strip.width,
    barClearance: {
      top: atTop ? clearance : 0,
      bottom: atTop ? 0 : clearance,
    },
  };
}

/**
 * Maps the hinge state, the native fold / camera regions and the window size to the layout
 * flags. Only a device that reports a hinge is a foldable: camera cut-outs alone (a Dynamic
 * Island can report a status-bar-high occlusion) never make one. The regions then supply the
 * fold geometry and the bar placement.
 */
export function deriveDuoLayout(
  regions: readonly ReservedRegion[],
  window: { width: number; height: number },
  hinge: HingeState | null,
): DuoLayout {
  if (!hinge) {
    return NOT_FOLDABLE;
  }

  const fold =
    regions.find((region) => region.kind === 'division' && region.active) ??
    null;
  const statusStrip = regions.find(
    ({ kind, frame }) =>
      kind === 'occlusion' &&
      Math.min(frame.width, frame.height) >= MIN_STATUS_STRIP_THICKNESS &&
      (frame.x <= 1 ||
        frame.y <= 1 ||
        frame.x + frame.width >= window.width - 1 ||
        frame.y + frame.height >= window.height - 1),
  );

  // The hinge status follows the display that is lit, not an angle: closed is the outer
  // display, the open states the inner one. `unknown` falls back to the window size.
  const display =
    hinge.status === 'closed'
      ? 'outer'
      : hinge.status === 'partiallyOpen' || hinge.status === 'fullyOpen'
        ? 'inner'
        : Math.min(window.width, window.height) >= INNER_DISPLAY_MIN_SHORT_SIDE
          ? 'inner'
          : 'outer';

  return {
    isFoldable: true,
    display,
    foldFrame: fold ? fold.frame : null,
    foldAxis: fold
      ? fold.frame.height >= fold.frame.width
        ? 'vertical'
        : 'horizontal'
      : null,
    sideBar:
      display === 'outer' ||
      (display === 'inner' && window.width > window.height),
    ...barPlacement(statusStrip?.frame, window),
  };
}

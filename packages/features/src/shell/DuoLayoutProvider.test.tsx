import { mockNativeModule } from '@altuu/attachment-bridge/mock';
import { useDuoLayout } from '@altuu/ui';
import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { DuoLayoutProvider, FOLD_SETTLE_DELAYS_MS } from './DuoLayoutProvider';

jest.mock('@altuu/attachment-bridge', () =>
  jest.requireActual('@altuu/attachment-bridge/mock'),
);

const mockGetRegions = mockNativeModule.getReservedRegions;
const mockGetHinge = mockNativeModule.getHingeState;

const division = (active: boolean) => ({
  kind: 'division' as const,
  active,
  frame: { x: 380, y: 0, width: 8, height: 800 },
});

function Probe() {
  const { isFoldable, foldFrame } = useDuoLayout();

  return (
    <Text testID="probe">{`${isFoldable}:${foldFrame ? 'folded' : 'flat'}`}</Text>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  mockGetRegions.mockReset().mockImplementation(async () => []);
  mockGetHinge.mockReset().mockImplementation(async () => null);
});

describe('DuoLayoutProvider', () => {
  beforeEach(() => {
    mockGetHinge.mockResolvedValue({ status: 'fullyOpen' });
  });

  it('stays not foldable on a device without a hinge, even with a camera strip', async () => {
    mockGetHinge.mockResolvedValue(null);
    mockGetRegions.mockResolvedValue([
      {
        kind: 'occlusion',
        active: true,
        frame: { x: 0, y: 0, width: 440, height: 62 },
      },
    ]);
    await render(
      <DuoLayoutProvider>
        <Probe />
      </DuoLayoutProvider>,
    );

    expect(screen.getByTestId('probe').props.children).toBe('false:flat');
  });

  it('becomes foldable when the first hinge update arrives after launch', async () => {
    mockGetHinge.mockResolvedValue(null);
    mockGetRegions.mockResolvedValue([division(false)]);
    await render(
      <DuoLayoutProvider>
        <Probe />
      </DuoLayoutProvider>,
    );

    expect(screen.getByTestId('probe').props.children).toBe('false:flat');

    mockGetHinge.mockResolvedValue({ status: 'fullyOpen' });
    await act(async () => {
      mockNativeModule.emitFoldChange();
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('probe').props.children).toBe('true:flat');
  });

  it('picks up folding from the hinge event without any window resize', async () => {
    mockGetRegions.mockResolvedValue([division(false)]);
    await render(
      <DuoLayoutProvider>
        <Probe />
      </DuoLayoutProvider>,
    );

    expect(screen.getByTestId('probe').props.children).toBe('true:flat');

    mockGetRegions.mockResolvedValue([division(true)]);
    await act(async () => {
      mockNativeModule.emitFoldChange();
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('probe').props.children).toBe('true:folded');

    mockGetRegions.mockResolvedValue([division(false)]);
    await act(async () => {
      mockNativeModule.emitFoldChange();
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('probe').props.children).toBe('true:flat');
  });

  it('reads again after the event when the regions lag behind the hinge', async () => {
    mockGetRegions.mockResolvedValue([division(false)]);
    await render(
      <DuoLayoutProvider>
        <Probe />
      </DuoLayoutProvider>,
    );

    await act(async () => {
      mockNativeModule.emitFoldChange();
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('probe').props.children).toBe('true:flat');

    mockGetRegions.mockResolvedValue([division(true)]);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(
        FOLD_SETTLE_DELAYS_MS[FOLD_SETTLE_DELAYS_MS.length - 1],
      );
    });

    expect(screen.getByTestId('probe').props.children).toBe('true:folded');
  });

  it('stops listening on unmount', async () => {
    mockGetRegions.mockResolvedValue([]);
    const view = await render(
      <DuoLayoutProvider>
        <Probe />
      </DuoLayoutProvider>,
    );

    expect(mockNativeModule.foldListenerCount()).toBe(1);

    await view.unmount();

    expect(mockNativeModule.foldListenerCount()).toBe(0);
    expect(screen.queryByTestId('probe')).toBeNull();
  });
});

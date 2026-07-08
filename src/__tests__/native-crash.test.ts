import { NativeModules } from 'react-native';

import type { ReadonlySpan } from '../core/span';
import {
  installNativeCrashInstrumentation,
  crashNativeForTesting,
  type NativeCrashRecord,
} from '../instrumentation/native-crash';

const consumeMock = NativeModules.RNOtelNativeCrash
  .consumePendingCrashes as jest.Mock;
const crashNowMock = NativeModules.RNOtelNativeCrash.crashNow as jest.Mock;

const makeRecord = (
  overrides: Partial<NativeCrashRecord> = {}
): NativeCrashRecord => ({
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  name: 'crash.native.SIGSEGV',
  kind: 'INTERNAL',
  startTimeMs: 1_700_000_000_000,
  endTimeMs: 1_700_000_000_000,
  attributes: {
    'exception.type': 'SIGSEGV',
    'exception.message': 'segfault',
    'crash.native': true,
    'crash.is_fatal': true,
    'crash.platform': 'android',
  },
  events: [],
  links: [],
  droppedEventsCount: 0,
  status: 'ERROR',
  statusMessage: 'segfault',
  ...overrides,
});

const makeExporter = () => {
  const exported: ReadonlySpan[] = [];
  return {
    exported,
    export: (spans: ReadonlySpan[]) => exported.push(...spans),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('installNativeCrashInstrumentation', () => {
  it('exports each pending crash (JSON strings) and returns the count', async () => {
    const r1 = makeRecord();
    const r2 = makeRecord({
      traceId: 'c'.repeat(32),
      name: 'crash.native.SIGABRT',
    });
    consumeMock.mockResolvedValueOnce([JSON.stringify(r1), JSON.stringify(r2)]);
    const exporter = makeExporter();

    const count = await installNativeCrashInstrumentation({ exporter });

    expect(count).toBe(2);
    expect(exporter.exported).toHaveLength(2);
    expect(exporter.exported[0]).toMatchObject({
      traceId: r1.traceId,
      name: 'crash.native.SIGSEGV',
      kind: 'INTERNAL',
      status: 'ERROR',
    });
    expect(exporter.exported[1]).toMatchObject({
      name: 'crash.native.SIGABRT',
    });
  });

  it('accepts pre-parsed record objects too', async () => {
    consumeMock.mockResolvedValueOnce([makeRecord()]);
    const exporter = makeExporter();

    const count = await installNativeCrashInstrumentation({ exporter });

    expect(count).toBe(1);
    expect(exporter.exported[0]).toMatchObject({
      name: 'crash.native.SIGSEGV',
    });
  });

  it('is a no-op and does not touch native when no exporter is given', async () => {
    const count = await installNativeCrashInstrumentation({
      exporter: undefined,
    });

    expect(count).toBe(0);
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it('skips a malformed record but still exports the valid ones', async () => {
    consumeMock.mockResolvedValueOnce([
      'not json {{{',
      JSON.stringify(makeRecord()),
    ]);
    const exporter = makeExporter();

    const count = await installNativeCrashInstrumentation({ exporter });

    expect(count).toBe(1);
    expect(exporter.exported).toHaveLength(1);
  });

  it('returns 0 when there are no pending crashes', async () => {
    consumeMock.mockResolvedValueOnce([]);
    const exporter = makeExporter();

    const count = await installNativeCrashInstrumentation({ exporter });

    expect(count).toBe(0);
    expect(exporter.exported).toHaveLength(0);
  });

  it('never throws when the native read rejects', async () => {
    consumeMock.mockRejectedValueOnce(new Error('bridge error'));
    const exporter = makeExporter();

    await expect(installNativeCrashInstrumentation({ exporter })).resolves.toBe(
      0
    );
    expect(exporter.exported).toHaveLength(0);
  });

  it('is a no-op when the native module is not linked', async () => {
    const original = NativeModules.RNOtelNativeCrash;
    // Simulate a JS-only / Expo Go install where the native module is absent.
    (NativeModules as Record<string, unknown>).RNOtelNativeCrash = undefined;
    const exporter = makeExporter();

    const count = await installNativeCrashInstrumentation({ exporter });

    expect(count).toBe(0);
    expect(exporter.exported).toHaveLength(0);
    (NativeModules as Record<string, unknown>).RNOtelNativeCrash = original;
  });
});

describe('crashNativeForTesting', () => {
  it('invokes the native crashNow when available', () => {
    crashNativeForTesting();
    expect(crashNowMock).toHaveBeenCalledTimes(1);
  });

  it('is a no-op when the native module is not linked', () => {
    const original = NativeModules.RNOtelNativeCrash;
    (NativeModules as Record<string, unknown>).RNOtelNativeCrash = undefined;

    expect(() => crashNativeForTesting()).not.toThrow();

    (NativeModules as Record<string, unknown>).RNOtelNativeCrash = original;
  });
});

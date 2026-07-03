/**
 * Native crash instrumentation — optional adapter.
 *
 * The SDK's built-in crash capture (`installErrorInstrumentation`) only sees the
 * JS thread. Native crashes — iOS Mach/signal/ObjC exceptions, Android JVM
 * exceptions — terminate the process before any JS runs, so they are invisible
 * to it.
 *
 * When the native module (`RNOtelNativeCrash`) is linked, it installs OS-level
 * crash handlers at process start and writes each crash to disk. This function,
 * called once after `otel.init(...)`, drains those persisted records on the next
 * launch and re-exports them through the SDK's span exporter — mirroring the
 * replay-on-launch flow in `installErrorInstrumentation` (errors.ts), but async
 * and multi-record, and sourced from native rather than the `StorageAdapter`.
 *
 * It is a no-op when the native module is absent (e.g. Expo Go, or a JS-only
 * install), so it is safe to call unconditionally.
 *
 * Usage:
 * ```ts
 * import { otel, installNativeCrashInstrumentation } from 'react-native-otel';
 *
 * otel.init({ ...config, exporter });
 * installNativeCrashInstrumentation({ exporter });
 * ```
 */

import { NativeModules } from 'react-native';

import type { ReadonlySpan } from '../core/span';

/**
 * The record shape the native side persists at crash time. It mirrors the
 * `CrashSpanRecord` written by `installErrorInstrumentation` so it survives the
 * `as unknown as ReadonlySpan` cast the OTLP exporter relies on. `events` and
 * `links` MUST be arrays — the exporter calls `.map()` on them.
 */
export interface NativeCrashRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: string;
  startTimeMs: number;
  endTimeMs: number;
  attributes: Record<string, unknown>;
  events: unknown[];
  links: unknown[];
  droppedEventsCount: number;
  status: string;
  statusMessage?: string;
}

interface RNOtelNativeCrashModule {
  /**
   * Reads and clears all crash records persisted since the last call. Returns
   * one JSON string per crash (or pre-parsed objects). Delete-on-read: the
   * exporter's WAL owns delivery retry once a record is handed off.
   */
  consumePendingCrashes(): Promise<Array<string | NativeCrashRecord>>;
  /** Testing utility: trigger a real native crash. Development/testing only. */
  crashNow?(): void;
}

const getNativeModule = (): RNOtelNativeCrashModule | undefined => {
  const mod = (NativeModules as Record<string, unknown>).RNOtelNativeCrash as
    | RNOtelNativeCrashModule
    | undefined;
  if (mod && typeof mod.consumePendingCrashes === 'function') {
    return mod;
  }
  return undefined;
};

/**
 * Drain and export any native crashes captured on the previous run. Safe to call
 * on every launch and when the native module is unavailable. Never throws.
 *
 * @returns the number of crash records exported.
 */
export async function installNativeCrashInstrumentation(params: {
  exporter?: { export(spans: ReadonlySpan[]): void };
}): Promise<number> {
  const { exporter } = params;
  const native = getNativeModule();
  if (!native || !exporter) {
    return 0;
  }

  let exported = 0;
  try {
    const pending = await native.consumePendingCrashes();
    if (!Array.isArray(pending)) {
      return 0;
    }
    for (const raw of pending) {
      try {
        const record = (
          typeof raw === 'string' ? JSON.parse(raw) : raw
        ) as NativeCrashRecord;
        exporter.export([record as unknown as ReadonlySpan]);
        exported += 1;
      } catch {
        // Skip a malformed record; continue with the rest.
      }
    }
  } catch {
    // Native read failed — nothing to replay this session.
  }
  return exported;
}

/**
 * Trigger a real native crash to verify the capture → replay flow end-to-end.
 * **Development/testing only** — never call this in production code. No-op when
 * the native module is unavailable.
 */
export function crashNativeForTesting(): void {
  const native = getNativeModule();
  if (native && typeof native.crashNow === 'function') {
    native.crashNow();
  }
}

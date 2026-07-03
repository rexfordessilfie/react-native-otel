#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * On-disk store for native crash records (iOS).
 *
 * Two kinds of files live under Application Support/rn-otel-crashes:
 *  - `*.json`  — full CrashSpanRecord written from the NSException handler
 *                (normal ObjC context, safe to build JSON).
 *  - `*.crash` — minimal raw file written by the async-signal-safe signal
 *                handler (signal number + backtrace). Normalized to a
 *                CrashSpanRecord on the next launch, in safe context.
 *
 * `consumeAll` returns one JSON string per crash (matching the Android bridge)
 * and deletes the files (delete-on-read; the JS exporter WAL owns delivery retry).
 */
@interface RNOtelCrashStore : NSObject

/// Crash directory path (created if needed). Also used by the signal handler.
+ (NSString *)crashDirectory;

/// Lowercase hex string of `byteCount` random bytes (matches src/core/ids.ts widths).
+ (NSString *)hexWithByteCount:(NSUInteger)byteCount;

/// Build + persist a full record from an uncaught NSException (normal context).
+ (void)writeExceptionRecord:(NSException *)exception;

/// Read + delete all pending records; returns one JSON string per crash.
+ (NSArray<NSString *> *)consumeAll;

@end

NS_ASSUME_NONNULL_END

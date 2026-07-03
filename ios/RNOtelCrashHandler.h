#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Installs OS-level crash handlers at process start (via +load), so native
 * crashes are captured before any React/JS init and without app-code changes:
 *
 *  - NSSetUncaughtExceptionHandler — ObjC/Swift NSException (normal context;
 *    builds a full JSON record).
 *  - sigaction for SIGABRT/SIGSEGV/SIGBUS/SIGILL/SIGFPE/SIGTRAP — async-signal-
 *    safe: writes only a minimal raw record (signal number + backtrace) to a
 *    pre-allocated path using raw write(), then restores the previous handler
 *    and re-raises so the OS + any chained reporter still run.
 *
 * NDK-style deeper fidelity (Mach exceptions, threads, registers) is out of
 * scope; escalate to KSCrash/PLCrashReporter if field data shows missed crashes.
 */
@interface RNOtelCrashHandler : NSObject

+ (void)install;

@end

NS_ASSUME_NONNULL_END

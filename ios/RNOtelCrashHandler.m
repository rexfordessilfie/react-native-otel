#import "RNOtelCrashHandler.h"
#import "RNOtelCrashStore.h"

#import <execinfo.h>
#import <fcntl.h>
#import <signal.h>
#import <stdlib.h>
#import <string.h>
#import <unistd.h>

// ---------------------------------------------------------------------------
// State captured at install time (normal context) for use by the signal handler.
// ---------------------------------------------------------------------------

// Pre-computed absolute path for this launch's potential signal crash. Only one
// signal crash can occur per process, so a single pre-allocated path is enough
// and lets the handler avoid any string formatting.
static char g_crashPath[1024];

// Previous handlers, saved so we can chain (per-signal for sigaction).
static struct sigaction g_previousActions[NSIG];
static NSUncaughtExceptionHandler *g_previousExceptionHandler = NULL;

// Reentrancy guard.
static volatile sig_atomic_t g_handlingSignal = 0;

// Alternate signal stack so we can still run after a stack-overflow SIGSEGV.
static stack_t g_signalStack;

static const int kHandledSignals[] = {
    SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGTRAP};
static const int kHandledSignalCount =
    (int)(sizeof(kHandledSignals) / sizeof(kHandledSignals[0]));

// --- async-signal-safe primitives -----------------------------------------

static void otelWriteBytes(int fd, const char *s, size_t n) {
  ssize_t ignored = write(fd, s, n);
  (void)ignored;
}

static void otelWriteCString(int fd, const char *s) {
  size_t n = 0;
  while (s[n] != '\0') {
    n++;
  }
  otelWriteBytes(fd, s, n);
}

static void otelWriteLong(int fd, long value) {
  char buf[24];
  int i = (int)sizeof(buf);
  int negative = value < 0;
  unsigned long v = negative ? (unsigned long)(-(value + 1)) + 1UL : (unsigned long)value;
  if (v == 0) {
    buf[--i] = '0';
  }
  while (v > 0) {
    buf[--i] = (char)('0' + (v % 10));
    v /= 10;
  }
  if (negative) {
    buf[--i] = '-';
  }
  otelWriteBytes(fd, &buf[i], sizeof(buf) - (size_t)i);
}

// --- signal handler (async-signal-safe only) -------------------------------

static void otelSignalHandler(int signo, siginfo_t *info, void *uapContext) {
  (void)info;
  (void)uapContext;

  if (g_handlingSignal) {
    // Already handling — restore default and re-raise to avoid loops.
    if (signo < NSIG) {
      sigaction(signo, &g_previousActions[signo], NULL);
    }
    raise(signo);
    return;
  }
  g_handlingSignal = 1;

  int fd = open(g_crashPath, O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (fd != -1) {
    otelWriteCString(fd, "signal ");
    otelWriteLong(fd, signo);
    otelWriteCString(fd, "\n");

    void *frames[128];
    int frameCount = backtrace(frames, 128);
    // backtrace_symbols_fd writes directly to the fd without malloc.
    backtrace_symbols_fd(frames, frameCount, fd);

    close(fd);
  }

  // Chain: restore the previous handler and re-raise so the OS crash log and
  // any other installed reporter still fire.
  if (signo < NSIG) {
    sigaction(signo, &g_previousActions[signo], NULL);
  }
  raise(signo);
}

// --- NSException handler (normal context) ----------------------------------

static void otelExceptionHandler(NSException *exception) {
  @try {
    [RNOtelCrashStore writeExceptionRecord:exception];
  } @catch (__unused NSException *e) {
    // Best effort.
  }
  if (g_previousExceptionHandler != NULL) {
    g_previousExceptionHandler(exception);
  }
}

@implementation RNOtelCrashHandler

+ (void)load {
  @autoreleasepool {
    [self install];
  }
}

+ (void)install {
  static BOOL installed = NO;
  if (installed) {
    return;
  }
  installed = YES;

  // Pre-compute the signal crash-file path (normal context; no formatting later).
  NSString *dir = [RNOtelCrashStore crashDirectory];
  NSString *path = [dir stringByAppendingPathComponent:
                            [NSString stringWithFormat:@"sig-%@.crash",
                                                       [[NSUUID UUID] UUIDString]]];
  strlcpy(g_crashPath, path.fileSystemRepresentation, sizeof(g_crashPath));

  // Alternate stack (malloc is fine here — normal context).
  g_signalStack.ss_sp = malloc(SIGSTKSZ);
  g_signalStack.ss_size = SIGSTKSZ;
  g_signalStack.ss_flags = 0;
  if (g_signalStack.ss_sp != NULL) {
    sigaltstack(&g_signalStack, NULL);
  }

  // ObjC/Swift exceptions.
  g_previousExceptionHandler = NSGetUncaughtExceptionHandler();
  NSSetUncaughtExceptionHandler(&otelExceptionHandler);

  // Fatal signals.
  struct sigaction action;
  memset(&action, 0, sizeof(action));
  action.sa_sigaction = otelSignalHandler;
  action.sa_flags = SA_SIGINFO | SA_ONSTACK;
  sigemptyset(&action.sa_mask);

  for (int i = 0; i < kHandledSignalCount; i++) {
    int signo = kHandledSignals[i];
    sigaction(signo, &action, &g_previousActions[signo]);
  }
}

@end

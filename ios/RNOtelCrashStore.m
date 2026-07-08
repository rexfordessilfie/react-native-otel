#import "RNOtelCrashStore.h"

@implementation RNOtelCrashStore

+ (NSString *)crashDirectory {
  NSString *base = NSSearchPathForDirectoriesInDomains(
      NSApplicationSupportDirectory, NSUserDomainMask, YES)
                       .firstObject;
  NSString *dir = [base stringByAppendingPathComponent:@"rn-otel-crashes"];
  [[NSFileManager defaultManager] createDirectoryAtPath:dir
                            withIntermediateDirectories:YES
                                             attributes:nil
                                                  error:nil];
  return dir;
}

+ (NSString *)hexWithByteCount:(NSUInteger)byteCount {
  NSMutableData *data = [NSMutableData dataWithLength:byteCount];
  arc4random_buf(data.mutableBytes, byteCount);
  const unsigned char *bytes = data.bytes;
  NSMutableString *hex = [NSMutableString stringWithCapacity:byteCount * 2];
  for (NSUInteger i = 0; i < byteCount; i++) {
    [hex appendFormat:@"%02x", bytes[i]];
  }
  return hex;
}

// Build a CrashSpanRecord-shaped dict. Mirrors the JS CrashSpanRecord so it
// survives the `as unknown as ReadonlySpan` cast: events/links MUST be arrays.
+ (NSDictionary *)recordWithType:(NSString *)type
                         message:(NSString *)message
                      stacktrace:(NSString *)stacktrace
                     timestampMs:(long long)timestampMs {
  NSDictionary *attributes = @{
    @"exception.type" : type ?: @"UnknownError",
    @"exception.message" : message ?: @"",
    @"exception.stacktrace" : stacktrace ?: @"",
    @"crash.native" : @(YES),
    @"crash.is_fatal" : @(YES),
    @"crash.platform" : @"ios",
  };
  return @{
    @"traceId" : [self hexWithByteCount:16],
    @"spanId" : [self hexWithByteCount:8],
    @"name" : [@"crash.native." stringByAppendingString:(type ?: @"UnknownError")],
    @"kind" : @"INTERNAL",
    @"startTimeMs" : @(timestampMs),
    @"endTimeMs" : @(timestampMs),
    @"attributes" : attributes,
    @"events" : @[],
    @"links" : @[],
    @"droppedEventsCount" : @(0),
    @"status" : @"ERROR",
    @"statusMessage" : message ?: @"",
  };
}

+ (void)writeRecord:(NSDictionary *)record extension:(NSString *)ext {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:record options:0 error:&error];
  if (data == nil || error != nil) {
    return;
  }
  NSString *name = [[self hexWithByteCount:8] stringByAppendingPathExtension:ext];
  NSString *path = [[self crashDirectory] stringByAppendingPathComponent:name];
  [data writeToFile:path atomically:YES];
}

+ (void)writeExceptionRecord:(NSException *)exception {
  @try {
    long long now = (long long)([[NSDate date] timeIntervalSince1970] * 1000.0);
    NSString *stacktrace = [exception.callStackSymbols componentsJoinedByString:@"\n"];
    NSDictionary *record = [self recordWithType:(exception.name ?: @"NSException")
                                        message:(exception.reason ?: @"")
                                     stacktrace:stacktrace
                                    timestampMs:now];
    [self writeRecord:record extension:@"json"];
  } @catch (__unused NSException *e) {
    // Best effort.
  }
}

// Convert a raw signal `.crash` file (written by the async-signal-safe handler)
// into a CrashSpanRecord JSON string, in safe context on the next launch.
+ (nullable NSString *)normalizeRawCrashAtPath:(NSString *)path {
  NSString *contents = [NSString stringWithContentsOfFile:path
                                                 encoding:NSUTF8StringEncoding
                                                    error:nil];
  if (contents.length == 0) {
    return nil;
  }

  // First line is "signal <n>"; the remainder is the backtrace.
  NSRange nl = [contents rangeOfString:@"\n"];
  NSString *header = nl.location == NSNotFound ? contents
                                              : [contents substringToIndex:nl.location];
  NSString *stacktrace = nl.location == NSNotFound
                             ? @""
                             : [contents substringFromIndex:nl.location + 1];

  int signo = 0;
  NSScanner *scanner = [NSScanner scannerWithString:header];
  [scanner scanString:@"signal" intoString:NULL];
  [scanner scanInt:&signo];

  const char *name = strsignal(signo);
  NSString *type = name ? [NSString stringWithUTF8String:name] : @"SIGNAL";

  // Timestamp from the file's modification date (crash happened just before launch).
  long long ts = (long long)([[NSDate date] timeIntervalSince1970] * 1000.0);
  NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:path error:nil];
  NSDate *mtime = attrs[NSFileModificationDate];
  if (mtime) {
    ts = (long long)([mtime timeIntervalSince1970] * 1000.0);
  }

  NSDictionary *record = [self recordWithType:type
                                      message:type
                                   stacktrace:stacktrace
                                  timestampMs:ts];
  NSData *data = [NSJSONSerialization dataWithJSONObject:record options:0 error:nil];
  return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
}

+ (NSArray<NSString *> *)consumeAll {
  NSMutableArray<NSString *> *out = [NSMutableArray array];
  @try {
    NSString *dir = [self crashDirectory];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSArray<NSString *> *files = [fm contentsOfDirectoryAtPath:dir error:nil];
    for (NSString *file in files) {
      NSString *path = [dir stringByAppendingPathComponent:file];
      @try {
        if ([file.pathExtension isEqualToString:@"json"]) {
          NSString *content = [NSString stringWithContentsOfFile:path
                                                        encoding:NSUTF8StringEncoding
                                                           error:nil];
          if (content.length > 0) {
            [out addObject:content];
          }
        } else if ([file.pathExtension isEqualToString:@"crash"]) {
          NSString *json = [self normalizeRawCrashAtPath:path];
          if (json.length > 0) {
            [out addObject:json];
          }
        } else {
          continue; // leave unrelated files untouched
        }
      } @catch (__unused NSException *e) {
        // Skip unreadable file.
      }
      [fm removeItemAtPath:path error:nil];
    }
  } @catch (__unused NSException *e) {
    // Directory access failed — return what we have.
  }
  return out;
}

@end

#import "RNOtelNativeCrash.h"
#import "RNOtelCrashStore.h"

@implementation RNOtelNativeCrash

// Exposes NativeModules.RNOtelNativeCrash to JS (works on old and new arch).
RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_EXPORT_METHOD(consumePendingCrashes
                  : (RCTPromiseResolveBlock)resolve rejecter
                  : (RCTPromiseRejectBlock)reject) {
  @try {
    NSArray<NSString *> *records = [RNOtelCrashStore consumeAll];
    resolve(records);
  } @catch (NSException *exception) {
    reject(@"RNOtelNativeCrash", exception.reason, nil);
  }
}

// Testing utility: abort() raises SIGABRT, exercising the signal handler path
// end-to-end. For development/testing only.
RCT_EXPORT_METHOD(crashNow) {
  abort();
}

@end

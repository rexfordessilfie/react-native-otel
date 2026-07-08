#import <React/RCTBridgeModule.h>

/**
 * Read side of the native crash bridge (iOS). JS calls consumePendingCrashes()
 * once after otel.init() to drain crashes captured on the previous run. Handler
 * installation happens separately at process start (RNOtelCrashHandler +load).
 */
@interface RNOtelNativeCrash : NSObject <RCTBridgeModule>
@end

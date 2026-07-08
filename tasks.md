# react-native-otel Improvement Tasks

## Status Legend
- [ ] Pending
- [x] Done
- [~] Future / out-of-scope

---

## Group 1 – Quick wins

- [x] 1. `src/version.ts` – SDK_VERSION constant from package.json
- [x] 2. `OtlpHttpMetricExporter` flush timer – `flushIntervalMs` + setInterval/destroy
- [x] 3. Jitter in `fetchWithRetry` – `delay * (0.5 + Math.random() * 0.5)`
- [x] 4. Custom resource attributes – `resourceAttributes?: Attributes` in OtelConfig

## Group 2 – New modules

- [x] 5. Multi-exporter – `MultiSpanExporter`, `MultiMetricExporter`, `MultiLogExporter`
- [x] 6. Sampler interface + built-ins (AlwaysOn, AlwaysOff, TraceIdRatio)
- [x] 7. Span links – `links?: SpanLink[]` on Span/ReadonlySpan; serialize in OTLP
- [x] 8. WAL for logs – `setStorage()` on `OtlpHttpLogExporter`
- [x] 9. Auto resource detection – `Platform.OS` / `Platform.Version` defaults in sdk.ts

## Group 3 – New instrumentation

- [x] 10. Fetch instrumentation – `createFetchInstrumentation(tracer, options?)`
- [x] 11. App startup – `installStartupInstrumentation(tracer)`
- [x] 12. Attribute sanitization caching – memoize in Counter/Gauge
- [x] 13. App lifecycle metrics – foreground/background counters in lifecycle.ts
- [x] 14. W3C Baggage + tracestate – inject `baggage` header; forward `tracestate`

## Group 4 – Architecture

- [x] 15. Span processor pipeline – `SpanProcessor` interface; Tracer accepts processors
- [x] 16. Circuit breaker in `fetchWithRetry` – 5 consecutive failures → 60s backoff
- [x] 17. Connectivity-aware flushing – `NetworkAdapter` interface in SDK

## Group 5 – Platform adapters

- [x] 18. Expo Router – `createExpoRouterInstrumentation(tracer)` using `usePathname`
- [x] 19. Deep links & push notifications – `createLinkingInstrumentation(tracer)`

## Group 6 – Tests

- [x] 20. Snapshot tests – `toMatchSnapshot()` on `buildBody()` results
- [x] 21. Integration test – mock HTTP OTLP server verify payload structure
- [~] 22. OTLP protobuf – **Future**: requires protobufjs (~30 KB), significant scope

## Group 7 – Native crash capture (optional native module)

- [x] 23. JS replay – `installNativeCrashInstrumentation({ exporter })` drains native
  crash records on launch and re-exports them as `crash.native.*` spans (reuses the
  errors.ts replay + the span exporter's WAL/retry/resource)
- [x] 24. Android capture – manifest-merged `ContentProvider` auto-installs a chained
  `setDefaultUncaughtExceptionHandler`; per-crash JSON in `filesDir/rn-otel-crashes`;
  legacy bridge `consumePendingCrashes` (old + new arch)
- [x] 25. iOS capture – `+load` installs `NSSetUncaughtExceptionHandler` +
  async-signal-safe `sigaction` handlers (SIGABRT/SIGSEGV/SIGBUS/SIGILL/SIGFPE/SIGTRAP);
  `RCTBridgeModule` `consumePendingCrashes`; podspec + `react-native.config.js`
- [x] 26. `crashNativeForTesting()` dev trigger + example wiring + docs
- [x] 27. Symbolication upload – `react-native-otel-upload-symbols` CLI
  (scripts/upload-symbols.mjs) posts iOS dSYMs (+UUIDs), Android R8 `mapping.txt`,
  and JS source maps to a configurable endpoint, keyed by `service`/`version`/`build`.
  Backend-side symbolication-on-ingest is the receiver's responsibility.
- [~] 28. Android NDK (C/C++ signal) capture – **Future**: needs POSIX signal handling
  + `.so` symbolication; most Android crashes are JVM (covered by #24)
- [~] 29. iOS Mach-exception fidelity – **Future**: escalate to KSCrash/PLCrashReporter
  only if field data shows the signal/NSException handlers miss real crashes
- [~] 30. Codegen TurboModule spec – **Future**: the legacy bridge already works on both
  arches; add a typed spec only if desired

---

## Notes

- OTLP protobuf marked as future: would add ~30 KB to bundle, needs `protobufjs` dep.
  Track in a separate issue when there is clear user demand.
- Native crash capture (Group 7) is opt-in and ships native code, so it only runs in
  bare / prebuilt apps (not Expo Go). The pure-JS core keeps its zero-native-dep story;
  README positioning was updated accordingly. On-device compile + a real crash test are
  the remaining verification gates (cannot be exercised in CI/JS unit tests).

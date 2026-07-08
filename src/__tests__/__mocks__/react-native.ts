export const AppState = {
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
};

export const NativeModules = {
  RNOtelNativeCrash: {
    consumePendingCrashes: jest.fn(async () => [] as unknown[]),
    crashNow: jest.fn(),
  },
};

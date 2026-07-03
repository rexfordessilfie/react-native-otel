// Autolinking config for the native crash-capture module.
// Phase 1 ships Android only; iOS is added in a later phase (declare `ios: {}`
// once the podspec exists). Listing platforms explicitly prevents the CLI from
// looking for an iOS podspec that isn't present yet.
module.exports = {
  dependency: {
    platforms: {
      android: {},
    },
  },
};

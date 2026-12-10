// The streak widget lives on the iOS Lock Screen only (no Android entry in
// app.config.js), so Android gets a stand-in with the same methods.
const KnowiaStreakWidget = {
  updateSnapshot() {},
  updateTimeline() {},
  reload() {},
};

export default KnowiaStreakWidget;

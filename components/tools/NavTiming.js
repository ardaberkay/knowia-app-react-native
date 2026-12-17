import { useSyncExternalStore } from 'react';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../ui/AppText';

// TEMPORARY: page transition timing, shown on screen by NavTimingOverlay.
// Off by default; holding the Home logo switches it on/off (until the app
// restarts). Remove this file and its hooks (App.js, AppNavigator.js,
// StandardCustomAppBar.js) once the measuring is done. Its labels are a
// developer readout, not app text, so they are not in the locale files.
//
// One line per transition, all in ms:
//   hazırlık  : navigate() called -> the new page rendered (JS)
//   başlama   : navigate() called -> the native animation started
//   animasyon : native animation start -> end (a stall at the start shows here)
//   takılma   : the longest gap between two frames while it ran
//   dokunma   : finger lifted -> JS got the touch (only if the clocks match)

const now = () => global.performance.now();

const MAX_LINES = 6;
const FINISH_DELAY_MS = 250; // both screens report their end; wait for the last
const GIVE_UP_MS = 2500; // an action that started no stack transition (tab switch...)
const OPEN_ACTIONS = new Set(['NAVIGATE', 'PUSH']);
const BACK_ACTIONS = new Set(['GO_BACK', 'POP', 'POP_TO_TOP']);

let enabled = false;
let lines = [];
const subscribers = new Set();
let currentName = null; // focused route, as of the last state change
let current = null; // the transition being measured
let lastFinishedAt = 0;
let lastTouch = null;
let finishTimer = null;
let giveUpTimer = null;

// Frame heartbeat (only while enabled): gaps between animation frames.
let rafId = null;
let lastFrameAt = 0;
let recentGaps = []; // { at, gap }

const notify = () => subscribers.forEach((fn) => fn());

const frame = () => {
  const t = now();
  if (lastFrameAt) {
    const gap = t - lastFrameAt;
    if (current) current.maxGap = Math.max(current.maxGap, gap);
    recentGaps.push({ at: t, gap });
    if (recentGaps.length > 90) recentGaps.shift();
  }
  lastFrameAt = t;
  rafId = requestAnimationFrame(frame);
};

const maxGapSince = (since) => recentGaps.reduce((max, g) => (g.at >= since ? Math.max(max, g.gap) : max), 0);

export const isNavTimingEnabled = () => enabled;
export const getNavTimingLines = () => lines;
export const subscribeNavTiming = (fn) => {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
};

export function toggleNavTiming() {
  enabled = !enabled;
  lines = [];
  current = null;
  recentGaps = [];
  lastFrameAt = 0;
  if (enabled) rafId = requestAnimationFrame(frame);
  else if (rafId != null) cancelAnimationFrame(rafId);
  notify();
  return enabled;
}

const begin = (dir, startedByAction) => {
  const t = now();
  current = {
    dir,
    from: currentName,
    to: null,
    actionAt: startedByAction ? t : null,
    stateAt: null,
    startAt: null,
    endAt: null,
    maxGap: 0,
    before: maxGapSince(t - 500),
    touchDelay: null,
  };
  if (startedByAction && lastTouch && t - lastTouch.js < 300) {
    const delay = lastTouch.js - lastTouch.native;
    if (delay >= 0 && delay < 1000) current.touchDelay = delay;
  }
  clearTimeout(giveUpTimer);
  giveUpTimer = setTimeout(() => {
    if (current && current.startAt == null) current = null;
  }, GIVE_UP_MS);
};

const ms = (value) => (value == null ? '?' : String(Math.round(value)));

const finish = () => {
  const c = current;
  current = null;
  if (!c || c.startAt == null || c.endAt == null) return;
  lastFinishedAt = now();
  const to = c.to || currentName || '?';
  const parts = [`${c.dir === 'open' ? '→' : '←'} ${c.from || '?'} › ${to}`];
  if (c.actionAt != null) {
    if (c.dir === 'open') parts.push(`hazırlık ${ms(c.stateAt != null ? c.stateAt - c.actionAt : null)}`);
    parts.push(`başlama ${ms(c.startAt - c.actionAt)}`);
  }
  parts.push(`animasyon ${ms(c.endAt - c.startAt)}`);
  parts.push(`takılma ${ms(c.maxGap)}`);
  parts.push(`önce ${ms(c.before)}`);
  if (c.touchDelay != null) parts.push(`dokunma ${ms(c.touchDelay)}`);
  lines = [...lines, parts.join('  ')].slice(-MAX_LINES);
  notify();
};

/** Root view's onTouchEnd. */
export function noteNavTouchEnd(event) {
  if (!enabled) return;
  lastTouch = { js: now(), native: Number(event?.nativeEvent?.timestamp) };
}

/** Every dispatched navigation action (container's '__unsafe_action__'). */
export function noteNavAction(action) {
  if (!enabled || !action?.type) return;
  if (OPEN_ACTIONS.has(action.type)) {
    begin('open', true);
  } else if (BACK_ACTIONS.has(action.type)) {
    // A native back (button, swipe) reports its pop only after the animation.
    if (!current && now() - lastFinishedAt > 600) begin('back', true);
  }
}

/** After every navigation state change, with the focused route's name. */
export function noteNavState(name) {
  if (enabled && current) {
    if (current.stateAt == null && current.actionAt != null) current.stateAt = now();
    if (name && name !== current.from) current.to = name;
  }
  currentName = name || currentName;
}

/** Stack screens' transitionStart / transitionEnd. */
export function noteNavTransition(phase) {
  if (!enabled) return;
  const t = now();
  if (phase === 'start') {
    if (!current) begin('back', false); // native back: no action came first
    if (current.startAt == null) current.startAt = t;
  } else if (current && current.startAt != null) {
    current.endAt = t;
    clearTimeout(finishTimer);
    finishTimer = setTimeout(finish, FINISH_DELAY_MS);
  }
}

export const navTimingScreenListeners = {
  transitionStart: () => noteNavTransition('start'),
  transitionEnd: () => noteNavTransition('end'),
};

/** The readout, above the tab bar; lets every touch through. */
export function NavTimingOverlay() {
  const insets = useSafeAreaInsets();
  const shown = useSyncExternalStore(subscribeNavTiming, getNavTimingLines);
  const on = useSyncExternalStore(subscribeNavTiming, isNavTimingEnabled);
  if (!on) return null;
  return (
    <View pointerEvents="none" style={[styles.overlay, { bottom: insets.bottom + 64 }]}>
      <Text style={styles.line} maxFontSizeMultiplier={1}>Ölçüm açık (kapatmak için logoya basılı tut)</Text>
      {shown.map((line, i) => (
        <Text key={`${i}-${line}`} style={styles.line} maxFontSizeMultiplier={1}>{line}</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 6,
    right: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.82)',
  },
  line: {
    color: '#fff',
    fontSize: 10.5,
    lineHeight: 15,
  },
});

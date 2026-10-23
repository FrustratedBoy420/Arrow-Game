import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Dimensions, Platform } from 'react-native';
import { getOrCreateSystemId } from '../utils/systemId';

/**
 * First-party analytics for the admin dashboard (POST /api/track), shared with the website.
 * Events are tagged platform "android" / "ios" so the dashboard can split app vs web traffic.
 * The backend hashes the device id; nothing personal is sent.
 */

type AnalyticsPayload = Record<string, string | number | boolean | undefined>;

export type AnalyticsEventName =
  | 'level_start'
  | 'move_correct'
  | 'move_wrong'
  | 'level_complete'
  | 'level_failed'
  | 'retry'
  | 'stars_earned'
  | 'session_start'
  | 'page_view'
  | 'heartbeat'
  | 'match_search'
  | 'match_end'
  | 'room_create'
  | 'room_join'
  | 'share';

/** App event names that map onto the backend's event types; anything else stays local (dev log only). */
const SERVER_TYPE: Partial<Record<AnalyticsEventName, string>> = {
  level_start: 'level_start',
  retry: 'level_start',
  level_complete: 'level_complete',
  level_failed: 'level_fail',
  session_start: 'session_start',
  page_view: 'page_view',
  heartbeat: 'heartbeat',
  match_search: 'match_search',
  match_end: 'match_end',
  room_create: 'room_create',
  room_join: 'room_join',
  share: 'share'
};

const DEFAULT_BACKEND_URL = 'https://arrow-game-be.vercel.app';
const FLUSH_MS = 5000;
const HEARTBEAT_MS = 60000;
const SESSION_IDLE_MS = 30 * 60 * 1000;

type Queued = { type: string; path: string; ts: number; props?: AnalyticsPayload | undefined };

let queue: Queued[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let currentPath = '/Home';
let lastViewPath = '';
let sessionId = '';
let lastActivity = 0;
let started = false;

const enabled = () => String(process.env.EXPO_PUBLIC_ENABLE_ANALYTICS ?? 'true').toLowerCase() !== 'false';

async function backendUrl(): Promise<string> {
  const saved = (await AsyncStorage.getItem('multiplayer_url'))?.trim();
  let base = saved || process.env.EXPO_PUBLIC_BACKEND_URL || DEFAULT_BACKEND_URL;
  if (!/^https?:\/\//.test(base)) base = `https://${base}`;
  return base.replace(/\/$/, '');
}

function deviceClass(): string {
  const { width, height } = Dimensions.get('window');
  return Math.min(width, height) >= 600 ? 'tablet' : 'mobile';
}

/** Starts a new session after 30 idle minutes (same rule as the website). */
function touchSession(): boolean {
  const now = Date.now();
  const isNew = !sessionId || now - lastActivity > SESSION_IDLE_MS;
  if (isNew) sessionId = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  lastActivity = now;
  return isNew;
}

async function flush() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = undefined;
  if (queue.length === 0) return;
  const events = queue.splice(0, 30);
  try {
    const [systemId, base] = await Promise.all([getOrCreateSystemId(), backendUrl()]);
    await fetch(`${base}/api/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemId,
        sessionId,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        context: { source: 'app', device: deviceClass() },
        events
      })
    });
  } catch {
    /* analytics must never break the game */
  }
  if (queue.length) void flush();
}

export function trackEvent(name: AnalyticsEventName, payload: AnalyticsPayload = {}) {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.log('[analytics]', name, payload);
  }
  const type = SERVER_TYPE[name];
  if (!type || !enabled()) return;
  if (touchSession() && type !== 'session_start') {
    queue.push({ type: 'session_start', path: currentPath, ts: Date.now() });
  }
  // the dashboard reads the level number from props.level
  const props: AnalyticsPayload = { ...payload };
  if (props.levelId !== undefined && props.level === undefined) props.level = Number(props.levelId);
  delete props.levelId;
  if (name === 'retry') props.replay = true;
  queue.push({ type, path: currentPath, ts: Date.now(), props: Object.keys(props).length ? props : undefined });
  if (!flushTimer) flushTimer = setTimeout(() => void flush(), FLUSH_MS);
}

/** Call from NavigationContainer onReady / onStateChange with the active route name. */
export function trackScreen(routeName: string | undefined) {
  if (!routeName) return;
  const path = `/${routeName}`;
  currentPath = path;
  if (path === lastViewPath) return;
  lastViewPath = path;
  trackEvent('page_view');
}

/** Call once after the app is ready: session start, heartbeat while active, flush on background. */
export function initAnalytics() {
  if (started) return;
  started = true;
  trackEvent('session_start');
  setInterval(() => {
    if (AppState.currentState === 'active') trackEvent('heartbeat');
  }, HEARTBEAT_MS);
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      if (Date.now() - lastActivity > SESSION_IDLE_MS) trackEvent('session_start');
    } else {
      void flush();
    }
  });
}

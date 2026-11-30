import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * One-time carry-over from the old React Native app (v1.x) to the web-based app (v2+).
 *
 * The old app kept progress in AsyncStorage; the new app runs the web game in a WebView,
 * which keeps progress in localStorage under `arrowverse-web-progress`. On first launch after
 * the update we read the old keys, convert them to the web store's shape, and seed localStorage
 * before the page scripts run. Players keep their device id (so the leaderboard entry stays theirs),
 * name, coins, boosters, skins, stars, achievements and match history.
 */

const OLD_STATE_KEY = 'arrowverse-multiplayer-progress';
const OLD_LEVELS_KEY = 'arrowverse-multiplayer-level-progress';
const OLD_UNLOCK_KEY = 'arrowverse-multiplayer-all-levels-unlocked';
const OLD_TERMS_KEY = 'has_accepted_terms_v1';
const SYSTEM_ID_KEY = 'game_system_id';
const NAME_KEYS = ['user_profile_name', 'multiplayer_name'];

type OldLevel = { levelNumber: number; starsEarned: number; isCompleted: boolean; bestTime: number | null };

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const strArr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Returns a JS snippet that seeds localStorage, or '' when there is nothing to migrate. */
export async function buildLegacyMigrationScript(): Promise<string> {
  let entries: readonly (readonly [string, string | null])[];
  try {
    entries = await AsyncStorage.multiGet([OLD_STATE_KEY, OLD_LEVELS_KEY, OLD_UNLOCK_KEY, OLD_TERMS_KEY, SYSTEM_ID_KEY, ...NAME_KEYS]);
  } catch {
    return '';
  }
  const get = (k: string) => entries.find(([key]) => key === k)?.[1] ?? null;

  const systemId = get(SYSTEM_ID_KEY);
  const persisted = parse<{ state?: Record<string, unknown> }>(get(OLD_STATE_KEY));
  const old = persisted?.state;
  if (!old && !systemId) return '';

  const state: Record<string, unknown> = {};
  const name = NAME_KEYS.map(get).find((n) => n && n.trim() && n !== 'Guest');
  if (name) state.name = name.trim().slice(0, 16);
  if (get(OLD_TERMS_KEY) === 'true') state.acceptedTerms = true;

  if (old) {
    state.hasSeenTutorial = true;
    state.coins = num(old.coins, 0);
    const inv = (old.inventory ?? {}) as Record<string, unknown>;
    state.inventory = { hints: num(inv.extraHints, 0), undos: num(inv.extraUndos, 0), lives: num(inv.extraLives, 0) };
    const owned = strArr(old.ownedSkins);
    if (owned?.length) state.ownedSkins = owned.includes('classic') ? owned : ['classic', ...owned];
    if (typeof old.activeSkinId === 'string') state.activeSkinId = old.activeSkinId;
    if (typeof old.selectedAvatarId === 'string') state.avatarId = old.selectedAvatarId;
    state.lastLevelId = num(old.currentLevelId, 1);
    state.winStreak = num(old.winStreak, 0);
    state.bestWinStreak = num(old.bestWinStreak, 0);
    state.totalArrowsCleared = num(old.totalArrowsCleared, 0);
    state.totalFlawlessWins = num(old.totalFlawlessWins, 0);
    state.fastestClearSeconds = typeof old.fastestClearSeconds === 'number' && old.fastestClearSeconds > 0 ? old.fastestClearSeconds : null;
    state.dailyStreakDay = num(old.dailyStreakDay, 0);
    state.lastDailyClaimDate = typeof old.lastDailyClaimDate === 'string' ? old.lastDailyClaimDate : null;
    state.lastSpinTs = typeof old.lastFreeSpinTimestamp === 'number' ? old.lastFreeSpinTimestamp : null;
    state.unlockedAchievements = strArr(old.unlockedAchievements) ?? [];
    state.claimedAchievements = strArr(old.claimedAchievements) ?? [];
    state.trophies = num(old.playerTrophies, 0);
    if (Array.isArray(old.multiplayerHistory)) state.history = old.multiplayerHistory;
    const daily = old.dailyPuzzleState as Record<string, unknown> | undefined;
    if (daily) {
      state.dailyPuzzle = {
        lastCompletedDate: typeof daily.lastCompletedDate === 'string' ? daily.lastCompletedDate : null,
        currentStreak: num(daily.currentStreak, 0),
        bestTimeSeconds: typeof daily.bestTimeSeconds === 'number' ? daily.bestTimeSeconds : null
      };
    }
    const settings: Record<string, boolean> = {};
    if (typeof old.soundEnabled === 'boolean') settings.sound = old.soundEnabled;
    if (typeof old.musicEnabled === 'boolean') settings.music = old.musicEnabled;
    if (typeof old.hapticsEnabled === 'boolean') settings.haptics = old.hapticsEnabled;
    if (Object.keys(settings).length) state.settings = settings;
  }

  const levels = parse<[number, OldLevel][]>(get(OLD_LEVELS_KEY));
  if (Array.isArray(levels)) {
    const progress: Record<number, { stars: number; bestTime: number }> = {};
    for (const [id, p] of levels) {
      if (p?.isCompleted && p.starsEarned > 0) progress[id] = { stars: Math.min(3, p.starsEarned), bestTime: p.bestTime ?? 0 };
    }
    state.progress = progress;
  }
  if (get(OLD_UNLOCK_KEY) === 'true') state.allUnlocked = true;

  const payload = JSON.stringify({ systemId, store: Object.keys(state).length ? { state, version: 2 } : null });
  // Runs before the page scripts. Only seeds a fresh install of the web store, and only once.
  return `(function(){try{var ls=window.localStorage;if(ls.getItem('atg-legacy-migrated'))return;var m=${payload};
if(m.systemId&&!ls.getItem('game_system_id'))ls.setItem('game_system_id',m.systemId);
if(m.store&&!ls.getItem('arrowverse-web-progress'))ls.setItem('arrowverse-web-progress',JSON.stringify(m.store));
ls.setItem('atg-legacy-migrated','1');}catch(e){}})();`;
}

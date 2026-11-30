import { AppState, type AppStateStatus } from 'react-native';
import mobileAds, {
  AdEventType,
  AdsConsent,
  AppOpenAd,
  InterstitialAd,
  RewardedAd,
  RewardedAdEventType,
  TestIds
} from 'react-native-google-mobile-ads';

/**
 * AdMob for the WebView app. Unit ids and on/off switches come from the admin panel
 * (`ads` in GET /api/config, same object the v1 app used); the defaults below are the live units.
 *
 * Placements (same as v1): app-open on launch and when the app returns from the background,
 * a banner under the page outside gameplay, interstitials on "restart level" and at the end of a
 * 1v1 match, rewarded videos for an extra hint, a continue after running out of lives, and an
 * extra spin of the lucky wheel.
 */

export type AdsConfig = {
  showAds: boolean;
  showBanner: boolean;
  showInterstitial: boolean;
  showAppOpen: boolean;
  showRewarded: boolean;
  androidBanner: string;
  androidInterstitial: string;
  androidAppOpen: string;
  androidRewarded: string;
  useTestAds?: boolean;
};

const API_URL = 'https://arrow-game-be.vercel.app';

const DEFAULTS: AdsConfig = {
  showAds: true,
  showBanner: true,
  showInterstitial: true,
  showAppOpen: true,
  showRewarded: true,
  androidBanner: 'ca-app-pub-1466180289159501/3095811477',
  androidInterstitial: 'ca-app-pub-1466180289159501/2069670266',
  androidAppOpen: 'ca-app-pub-1466180289159501/1199286193',
  androidRewarded: 'ca-app-pub-1466180289159501/6436078651',
  useTestAds: false
};

/** Minimum gap between two full-screen ads (interstitial or app-open). */
const FULLSCREEN_GAP_MS = 60_000;
/** Google drops app-open ads after 4 hours. */
const APP_OPEN_TTL_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 30_000;

type Listener = () => void;

class AdManager {
  config: AdsConfig = DEFAULTS;
  started = false;
  private canRequest = false;
  private showing = false;
  private lastFullscreenAt = 0;
  private inGame = () => false;
  private listeners = new Set<Listener>();

  private rewarded: RewardedAd | null = null;
  private rewardedReady = false;
  private interstitial: InterstitialAd | null = null;
  private interstitialReady = false;
  private appOpen: AppOpenAd | null = null;
  private appOpenReadyAt = 0;
  private showAppOpenWhenLoaded = false;
  private appState: AppStateStatus = AppState.currentState;

  /** Notified when rewarded availability or the banner switch changes. */
  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
  private notify() {
    this.listeners.forEach((l) => l());
  }

  get isRewardedReady() {
    return this.canRequest && this.on('showRewarded') && this.rewardedReady;
  }
  get isBannerEnabled() {
    return this.canRequest && this.on('showBanner');
  }
  get isShowingFullscreen() {
    return this.showing;
  }

  private on(key: 'showBanner' | 'showInterstitial' | 'showAppOpen' | 'showRewarded') {
    return this.config.showAds && this.config[key];
  }

  unit(kind: 'banner' | 'interstitial' | 'appOpen' | 'rewarded'): string {
    if (__DEV__ || this.config.useTestAds) {
      return { banner: TestIds.ADAPTIVE_BANNER, interstitial: TestIds.INTERSTITIAL, appOpen: TestIds.APP_OPEN, rewarded: TestIds.REWARDED }[kind];
    }
    return {
      banner: this.config.androidBanner,
      interstitial: this.config.androidInterstitial,
      appOpen: this.config.androidAppOpen,
      rewarded: this.config.androidRewarded
    }[kind];
  }

  /** Call once at launch. `inGame` tells whether the player is mid-level or mid-match. */
  async start(inGame: () => boolean) {
    if (this.started) return;
    this.started = true;
    this.inGame = inGame;
    await this.loadConfig();
    if (!this.config.showAds) return;

    try {
      // EU/UK users get Google's consent form (UMP) before any ad request
      const consent = await AdsConsent.gatherConsent();
      this.canRequest = consent.canRequestAds;
    } catch {
      // consent service unreachable: Google still allows non-personalized requests where no form is required
      this.canRequest = true;
    }
    if (!this.canRequest) return;

    try {
      await mobileAds().initialize();
    } catch {
      return;
    }
    this.notify();
    this.showAppOpenWhenLoaded = true;
    this.loadAppOpen();
    this.loadInterstitial();
    this.loadRewarded();
    // the launch ad is only worth showing while the player is still on the first screen
    setTimeout(() => (this.showAppOpenWhenLoaded = false), 8000);

    AppState.addEventListener('change', (next) => {
      const cameBack = /inactive|background/.test(this.appState) && next === 'active';
      this.appState = next;
      if (cameBack) this.maybeShowAppOpen();
    });
  }

  private async loadConfig() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(`${API_URL}/api/config`, { signal: ctrl.signal });
      clearTimeout(t);
      const json = (await res.json()) as { ads?: Partial<AdsConfig> };
      if (json.ads) this.config = { ...DEFAULTS, ...json.ads };
    } catch {
      /* offline: keep defaults */
    }
  }

  private fullscreenAllowed() {
    return !this.showing && Date.now() - this.lastFullscreenAt >= FULLSCREEN_GAP_MS;
  }

  private fullscreenClosed() {
    this.showing = false;
    this.lastFullscreenAt = Date.now();
  }

  // ── app open ──
  private loadAppOpen() {
    if (!this.on('showAppOpen')) return;
    const ad = AppOpenAd.createForAdRequest(this.unit('appOpen'));
    this.appOpen = ad;
    this.appOpenReadyAt = 0;
    ad.addAdEventListener(AdEventType.LOADED, () => {
      this.appOpenReadyAt = Date.now();
      if (this.showAppOpenWhenLoaded) {
        this.showAppOpenWhenLoaded = false;
        this.maybeShowAppOpen();
      }
    });
    ad.addAdEventListener(AdEventType.ERROR, () => {
      this.appOpen = null;
      setTimeout(() => this.loadAppOpen(), RETRY_MS);
    });
    ad.addAdEventListener(AdEventType.CLOSED, () => {
      this.fullscreenClosed();
      this.loadAppOpen();
    });
    ad.load();
  }

  private maybeShowAppOpen() {
    if (!this.on('showAppOpen') || !this.appOpen || !this.fullscreenAllowed() || this.inGame()) return;
    if (!this.appOpenReadyAt) return;
    if (Date.now() - this.appOpenReadyAt > APP_OPEN_TTL_MS) {
      this.loadAppOpen();
      return;
    }
    this.showing = true;
    this.appOpen.show().catch(() => {
      this.showing = false;
      this.loadAppOpen();
    });
  }

  // ── interstitial ──
  private loadInterstitial() {
    if (!this.on('showInterstitial')) return;
    const ad = InterstitialAd.createForAdRequest(this.unit('interstitial'));
    this.interstitial = ad;
    this.interstitialReady = false;
    ad.addAdEventListener(AdEventType.LOADED, () => (this.interstitialReady = true));
    ad.addAdEventListener(AdEventType.ERROR, () => {
      this.interstitialReady = false;
      setTimeout(() => this.loadInterstitial(), RETRY_MS);
    });
    ad.load();
  }

  /** Resolves when the ad closes, or at once when no ad may be shown. */
  showInterstitial(): Promise<void> {
    const ad = this.interstitial;
    if (!this.canRequest || !this.on('showInterstitial') || !ad || !this.interstitialReady || !this.fullscreenAllowed()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const off = ad.addAdEventListener(AdEventType.CLOSED, () => {
        off();
        this.fullscreenClosed();
        this.loadInterstitial();
        resolve();
      });
      this.showing = true;
      this.interstitialReady = false;
      ad.show().catch(() => {
        off();
        this.showing = false;
        this.loadInterstitial();
        resolve();
      });
    });
  }

  // ── rewarded ──
  private loadRewarded() {
    if (!this.on('showRewarded')) return;
    const ad = RewardedAd.createForAdRequest(this.unit('rewarded'));
    this.rewarded = ad;
    this.setRewardedReady(false);
    ad.addAdEventListener(RewardedAdEventType.LOADED, () => this.setRewardedReady(true));
    ad.addAdEventListener(AdEventType.ERROR, () => {
      this.setRewardedReady(false);
      setTimeout(() => this.loadRewarded(), RETRY_MS);
    });
    ad.load();
  }

  private setRewardedReady(v: boolean) {
    if (this.rewardedReady === v) return;
    this.rewardedReady = v;
    this.notify();
  }

  /** Resolves true only if the player earned the reward. */
  showRewarded(): Promise<boolean> {
    const ad = this.rewarded;
    if (!this.isRewardedReady || !ad || this.showing) return Promise.resolve(false);
    return new Promise((resolve) => {
      let earned = false;
      const offEarned = ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => (earned = true));
      const offClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
        offEarned();
        offClosed();
        // a rewarded video was chosen by the player, so it doesn't count towards the interstitial gap
        this.showing = false;
        this.loadRewarded();
        resolve(earned);
      });
      this.showing = true;
      this.setRewardedReady(false);
      ad.show().catch(() => {
        offEarned();
        offClosed();
        this.showing = false;
        this.loadRewarded();
        resolve(false);
      });
    });
  }
}

export const ads = new AdManager();

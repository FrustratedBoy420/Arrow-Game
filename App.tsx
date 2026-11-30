import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, Share, StyleSheet, Vibration } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { WebViewNavigation, WebViewOpenWindowEvent } from 'react-native-webview/lib/WebViewTypes';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BannerAd, BannerAdSize } from 'react-native-google-mobile-ads';
import { buildLegacyMigrationScript } from './src/legacyMigration';
import { ads } from './src/ads';

/**
 * The whole game is the web build of arrow-game-web (`npm run build:app`), shipped offline in
 * android/app/src/main/assets/web by plugins/withWebAssets.js. This shell only adds what a page
 * can't do on its own inside a WebView: share sheet, clipboard, vibration, external links,
 * the Android back button, deep links and the status bar colour.
 */
const ENTRY = 'file:///android_asset/web/index.html';
const COLORS = { light: '#f6f1e8', dark: '#1e1b18' } as const;

void SplashScreen.preventAutoHideAsync().catch(() => {});

/** Polyfills the page uses; each forwards to the native side through postMessage. */
const BRIDGE = `(function(){
  var post=function(m){try{window.ReactNativeWebView.postMessage(JSON.stringify(m));}catch(e){}};
  navigator.share=function(d){d=d||{};post({type:'share',title:d.title,text:d.text,url:d.url});return Promise.resolve();};
  navigator.canShare=function(){return true;};
  try{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:function(t){post({type:'copy',text:String(t)});return Promise.resolve();},
    readText:function(){return Promise.resolve('');}
  }});}catch(e){}
  navigator.vibrate=function(p){post({type:'vibrate',pattern:p});return true;};
  window.open=function(u){if(u)post({type:'open',url:String(u)});return null;};
  var report=function(){post({type:'route',hash:location.hash||'#/',theme:document.documentElement.getAttribute('data-theme')||'light'});};
  window.addEventListener('hashchange',report);
  document.addEventListener('DOMContentLoaded',function(){
    report();
    new MutationObserver(report).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  });
})();true;`;

type BridgeMessage =
  | { type: 'share'; title?: string; text?: string; url?: string }
  | { type: 'copy'; text: string }
  | { type: 'vibrate'; pattern: number | number[] }
  | { type: 'open'; url: string }
  | { type: 'route'; hash: string; theme: string }
  | { type: 'ad'; kind: 'rewarded' | 'interstitial'; placement: string; id: number };

/** Mid-level or mid-match routes: no app-open ads and no banner there. */
const IN_GAME = /^#\/(play\/\d+|daily\/play|rush\/play|arena\/(quick|friend)|join\/)/;

/** arrowversemultiplayer://join/ABCD → "#/join/ABCD" */
function hashFromDeepLink(url: string | null): string | null {
  const m = url?.match(/join\/([A-Za-z0-9]+)/);
  return m ? `#/join/${m[1]!.toUpperCase()}` : null;
}

const isLocal = (url: string) => url.startsWith('file:///android_asset/') || url.startsWith('about:') || url.startsWith('data:') || url.startsWith('blob:');

export default function App() {
  const web = useRef<WebView>(null);
  const route = useRef('#/');
  const [boot, setBoot] = useState<{ script: string; uri: string } | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [inGame, setInGame] = useState(false);
  const [bannerOn, setBannerOn] = useState(false);

  /** Tells the page whether a rewarded video can be offered right now. */
  const pushAdState = useCallback(() => {
    web.current?.injectJavaScript(`window.__atgAds&&window.__atgAds.setState({rewarded:${ads.isRewardedReady}});true;`);
  }, []);

  useEffect(() => {
    const off = ads.subscribe(() => {
      pushAdState();
      setBannerOn(ads.isBannerEnabled);
    });
    void ads.start(() => IN_GAME.test(route.current));
    return off;
  }, [pushAdState]);

  useEffect(() => {
    void (async () => {
      const [migration, initial] = await Promise.all([buildLegacyMigrationScript(), Linking.getInitialURL().catch(() => null)]);
      setBoot({ script: migration + BRIDGE, uri: ENTRY + (hashFromDeepLink(initial) ?? '') });
    })();
  }, []);

  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      const hash = hashFromDeepLink(url);
      if (hash) web.current?.injectJavaScript(`location.hash=${JSON.stringify(hash)};true;`);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const atHome = route.current === '#/' || route.current === '#' || route.current === '';
      if (atHome) return false; // let Android close the app
      web.current?.injectJavaScript('history.back();true;');
      return true;
    });
    return () => sub.remove();
  }, []);

  const openExternal = useCallback((url: string) => {
    Linking.openURL(url).catch(() => {});
  }, []);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: BridgeMessage;
      try {
        msg = JSON.parse(e.nativeEvent.data) as BridgeMessage;
      } catch {
        return;
      }
      switch (msg.type) {
        case 'share': {
          const message = [msg.text, msg.url].filter(Boolean).join(' ');
          Share.share({ title: msg.title, message }).catch(() => {});
          break;
        }
        case 'copy':
          void Clipboard.setStringAsync(msg.text);
          break;
        case 'vibrate':
          if (Array.isArray(msg.pattern)) Vibration.vibrate([0, ...msg.pattern]);
          else if (typeof msg.pattern === 'number' && msg.pattern > 0) Vibration.vibrate(msg.pattern);
          else Vibration.cancel();
          break;
        case 'open':
          openExternal(msg.url);
          break;
        case 'route':
          route.current = msg.hash.split('?')[0] ?? '#/';
          setInGame(IN_GAME.test(route.current));
          setTheme(msg.theme === 'dark' ? 'dark' : 'light');
          break;
        case 'ad': {
          const done = (ok: boolean) =>
            web.current?.injectJavaScript(`window.__atgAds&&window.__atgAds.resolve(${Number(msg.id)},${ok});true;`);
          if (msg.kind === 'rewarded') void ads.showRewarded().then(done);
          else void ads.showInterstitial().then(() => done(true));
          break;
        }
      }
    },
    [openExternal]
  );

  const onShouldStartLoad = useCallback(
    (req: WebViewNavigation) => {
      if (isLocal(req.url)) return true;
      openExternal(req.url);
      return false;
    },
    [openExternal]
  );

  const onOpenWindow = useCallback((e: WebViewOpenWindowEvent) => openExternal(e.nativeEvent.targetUrl), [openExternal]);

  const bg = COLORS[theme];
  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.root, { backgroundColor: bg }]} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style={theme === 'dark' ? 'light' : 'dark'} backgroundColor={bg} />
        {boot && (
          <WebView
            ref={web}
            source={{ uri: boot.uri }}
            style={{ backgroundColor: bg }}
            originWhitelist={['*']}
            injectedJavaScriptBeforeContentLoaded={boot.script}
            onMessage={onMessage}
            onShouldStartLoadWithRequest={onShouldStartLoad}
            onOpenWindow={onOpenWindow}
            setSupportMultipleWindows
            javaScriptEnabled
            domStorageEnabled
            allowFileAccess
            allowFileAccessFromFileURLs
            mediaPlaybackRequiresUserAction={false}
            textZoom={100}
            overScrollMode="never"
            setBuiltInZoomControls={false}
            showsVerticalScrollIndicator={false}
            pullToRefreshEnabled={false}
            cacheEnabled
            onLoadEnd={() => {
              void SplashScreen.hideAsync().catch(() => {});
              pushAdState();
            }}
            onRenderProcessGone={() => web.current?.reload()}
          />
        )}
        {bannerOn && !inGame && (
          <BannerAd unitId={ads.unit('banner')} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 }
});

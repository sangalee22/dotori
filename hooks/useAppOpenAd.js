import { useEffect, useRef } from 'react';
import { AppState, Platform, NativeModules } from 'react-native';

const hasGoogleAds = !!NativeModules.RNGoogleMobileAdsModule;

const TEST_ID = Platform.OS === 'android'
  ? 'ca-app-pub-3940256099942544/9257395921'  // Android 앱오픈 테스트 ID
  : 'ca-app-pub-3940256099942544/5662855259';
const PROD_ID = Platform.OS === 'android'
  ? 'ca-app-pub-9552392941451192/5550905229'
  : 'ca-app-pub-9552392941451192/1894404277';
const AD_UNIT_ID = __DEV__ ? TEST_ID : PROD_ID;

let admobInitialized = false;
// 타이머 실행 중 AppOpenAd 노출 방지 — Modal 충돌 (onShow 미발화 → touch freeze) 예방
let _isTimerActive = false;
export const setAdTimerActive = (active) => { _isTimerActive = active; };

export default function useAppOpenAd(isLoggedIn) {
  const adRef = useRef(null);
  const appState = useRef(AppState.currentState);
  const isAdLoaded = useRef(false);

  useEffect(() => {
    if (Platform.OS === 'web' || !isLoggedIn || !hasGoogleAds) return;

    let subscription;
    let isMounted = true;
    const listenerRemovers = [];
    const removeListeners = () => {
      listenerRemovers.forEach(r => r?.());
      listenerRemovers.length = 0;
    };

    const run = async () => {
      try {
        const { default: mobileAds, AppOpenAd, AdEventType } = await import('react-native-google-mobile-ads');

        if (!admobInitialized) {
          await mobileAds().initialize();
          admobInitialized = true;
        }

        const loadAd = () => {
          if (!isMounted) return;
          try {
            removeListeners();
            const ad = AppOpenAd.createForAdRequest(AD_UNIT_ID);
            listenerRemovers.push(
              ad.addAdEventListener(AdEventType.LOADED, () => {
                if (isMounted) isAdLoaded.current = true;
              }),
              ad.addAdEventListener(AdEventType.CLOSED, () => {
                if (isMounted) {
                  isAdLoaded.current = false;
                  loadAd();
                }
              }),
              ad.addAdEventListener(AdEventType.ERROR, () => {
                if (isMounted) isAdLoaded.current = false;
              }),
            );
            adRef.current = ad;
            ad.load();
          } catch (e) {
          }
        };

        loadAd();

        subscription = AppState.addEventListener('change', (nextState) => {
          if (appState.current.match(/inactive|background/) && nextState === 'active') {
            if (isAdLoaded.current && adRef.current && !_isTimerActive) {
              adRef.current.show().catch(() => {});
            }
          }
          appState.current = nextState;
        });
      } catch (e) {
      }
    };

    run();

    return () => {
      isMounted = false;
      subscription?.remove();
      removeListeners();
    };
  }, [isLoggedIn]);
}

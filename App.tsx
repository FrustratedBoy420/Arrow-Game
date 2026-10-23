import 'react-native-gesture-handler';

import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { audioManager } from './src/utils/audio';
import { initializeLevelManagement } from './src/systems/levelManagementInit';
import { adManager } from './src/utils/ads';

import { FailScreen } from './src/screens/FailScreen';
import { GameplayScreen } from './src/screens/GameplayScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LevelSelectScreen } from './src/screens/LevelSelectScreen';
import { MultiplayerFriendsScreen } from './src/screens/MultiplayerFriendsScreen';
import { MultiplayerModeSelectScreen } from './src/screens/MultiplayerModeSelectScreen';
import { MultiplayerRandomScreen } from './src/screens/MultiplayerRandomScreen';
import { TutorialScreen } from './src/screens/TutorialScreen';
import { VictoryScreen } from './src/screens/VictoryScreen';
import { TermsScreen } from './src/screens/TermsScreen';
import { ShopScreen } from './src/screens/ShopScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { LeaderboardScreen } from './src/screens/LeaderboardScreen';
import { AchievementToast } from './src/components/AchievementToast';
import { theme } from './src/theme/theme';

import { useGameStore } from './src/state/gameStore';
import { CURRENT_APP_VERSION, isVersionOlder } from './src/config/version';
import { ForcedUpdateScreen } from './src/components/ForcedUpdateScreen';

export type RootStackParamList = {
  Home: undefined;
  Tutorial: undefined;
  Gameplay: undefined;
  LevelSelect: undefined;
  Victory: undefined;
  Fail: undefined;
  Shop: undefined;
  Profile: undefined;
  Leaderboard: undefined;
  MultiplayerModeSelect: undefined;
  MultiplayerFriends: { roomCode?: string } | undefined;
  MultiplayerRandom: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

import { registerUserProfile } from './src/utils/userRegistration';
import { initAnalytics, trackScreen } from './src/analytics/analytics';

import * as SplashScreen from 'expo-splash-screen';

// Deep linking configuration for React Navigation
const linking = {
  prefixes: ['arrowversemultiplayer://'],
  config: {
    screens: {
      MultiplayerFriends: 'join/:roomCode',
    },
  },
};

// Prevent splash screen from auto-hiding until we finish loading resources
SplashScreen.preventAutoHideAsync();

export default function App() {
  const navigationRef = useNavigationContainerRef();
  const versionConfig = useGameStore((s) => s.versionConfig);

  const [appIsReady, setAppIsReady] = useState(false);
  const [hasAcceptedTerms, setHasAcceptedTerms] = useState<boolean | null>(null);

  useEffect(() => {
    const prepare = async () => {
      try {
        await audioManager.init();
        await initializeLevelManagement();
        await adManager.initialize();

        // Check if terms and privacy policy have been accepted
        const acceptedValue = await AsyncStorage.getItem('has_accepted_terms_v1');
        const accepted = acceptedValue === 'true';
        setHasAcceptedTerms(accepted);

        if (accepted) {
          // Register user profile asynchronously to prevent blocking app startup
          void registerUserProfile();
        }

        // Fetch latest game config on startup to ensure we have the newest version config and avoid deadlock
        await useGameStore.getState().fetchGameConfig();
      } catch (e) {
        console.warn(e);
      } finally {
        setAppIsReady(true);
        initAnalytics();
        await SplashScreen.hideAsync();
      }
    };
    void prepare();
  }, []);

  useEffect(() => {
    useGameStore.setState({
      resetAppFlow: () => {
        setHasAcceptedTerms(false);
      }
    });
  }, []);

  const handleTermsAccept = async () => {
    try {
      await AsyncStorage.setItem('has_accepted_terms_v1', 'true');
      setHasAcceptedTerms(true);
      // Register profile immediately after acceptance (non-blocking)
      void registerUserProfile();
    } catch (e) {
      console.warn(e);
    }
  };

  const handleTermsReject = () => {
    BackHandler.exitApp();
  };

  // Determine if a critical forced update is required
  const isForcedUpdateRequired = 
    versionConfig && 
    versionConfig.critical && 
    isVersionOlder(CURRENT_APP_VERSION, versionConfig.critical);

  if (isForcedUpdateRequired) {
    return (
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <ForcedUpdateScreen 
            currentVersion={CURRENT_APP_VERSION} 
            requiredVersion={versionConfig!.critical} 
          />
        </GestureHandlerRootView>
      </SafeAreaProvider>
    );
  }

  if (!appIsReady || hasAcceptedTerms === null) {
    return null;
  }

  // Display terms consent screen if not accepted yet
  if (!hasAcceptedTerms) {
    return (
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <TermsScreen onAccept={handleTermsAccept} onReject={handleTermsReject} />
        </GestureHandlerRootView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <NavigationContainer
          ref={navigationRef}
          linking={linking}
          onReady={() => trackScreen(navigationRef.getCurrentRoute()?.name)}
          onStateChange={() => trackScreen(navigationRef.getCurrentRoute()?.name)}
        >
          <StatusBar style="dark" backgroundColor={theme.colors.bgPrimary} />
          <Stack.Navigator
            initialRouteName="Home"
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: theme.colors.bgPrimary },
              animation: 'fade'
            }}
          >
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="Tutorial" component={TutorialScreen} />
            <Stack.Screen name="LevelSelect" component={LevelSelectScreen} />
            <Stack.Screen name="Gameplay" component={GameplayScreen} />
            <Stack.Screen name="Victory" component={VictoryScreen} />
            <Stack.Screen name="Fail" component={FailScreen} />
            <Stack.Screen name="Shop" component={ShopScreen} />
            <Stack.Screen name="Profile" component={ProfileScreen} />
            <Stack.Screen name="Leaderboard" component={LeaderboardScreen} />
            <Stack.Screen name="MultiplayerModeSelect" component={MultiplayerModeSelectScreen} />
            <Stack.Screen name="MultiplayerFriends" component={MultiplayerFriendsScreen} />
            <Stack.Screen name="MultiplayerRandom" component={MultiplayerRandomScreen} />
          </Stack.Navigator>
        </NavigationContainer>
        <AchievementToast />
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

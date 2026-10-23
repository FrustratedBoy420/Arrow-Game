import AsyncStorage from '@react-native-async-storage/async-storage';

/** Stable per-install device id (`SYS-…`), shared by profile sync and analytics. */
export async function getOrCreateSystemId(): Promise<string> {
  let systemId = await AsyncStorage.getItem('game_system_id');
  if (!systemId) {
    const randomPart = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    const timestampPart = Date.now().toString(36);
    systemId = `SYS-${randomPart.toUpperCase()}-${timestampPart.toUpperCase()}`;
    await AsyncStorage.setItem('game_system_id', systemId);
  }
  return systemId;
}

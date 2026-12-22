import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const openAIAndroidCheckEnabled = Platform.OS === 'android' &&
  (__DEV__ || Constants.expoConfig?.extra?.openAIAndroidVoiceCheck === true);

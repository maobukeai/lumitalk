import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** Keep floating actions out of the way while editing on edge-to-edge screens. */
export function useSoftKeyboardVisible() {
  const [visible, setVisible] = useState(() => Platform.OS !== 'web' && Keyboard.isVisible());
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
    setVisible(Keyboard.isVisible());
    return () => { show.remove(); hide.remove(); };
  }, []);
  return visible;
}

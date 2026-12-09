import { ReactNode, useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Platform, Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

const native = Platform.OS !== 'web';
const quiet = () => undefined;

/** Haptic feedback for user actions; silent on web and on devices without a motor. */
export const haptic = {
  tap: () => { if (native) Haptics.selectionAsync().catch(quiet); },
  success: () => { if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(quiet); },
  warning: () => { if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(quiet); },
};

const APressable = Animated.createAnimatedComponent(Pressable);
const SPRING = { damping: 18, stiffness: 420, mass: 0.6 };

/**
 * A pressable that dips slightly while held, so every tap answers visibly.
 * Skips the scale when the OS asks for reduced motion.
 */
export function PressableScale({ children, style, onPress, scaleTo = 0.97, haptics = true, ...rest }: Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode; style?: StyleProp<ViewStyle>; scaleTo?: number; haptics?: boolean;
}) {
  const scale = useSharedValue(1);
  const reduce = useReducedMotion();
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <APressable
      {...rest}
      onPressIn={(e: GestureResponderEvent) => { if (!reduce) scale.value = withSpring(scaleTo, SPRING); rest.onPressIn?.(e); }}
      onPressOut={(e: GestureResponderEvent) => { scale.value = withSpring(1, SPRING); rest.onPressOut?.(e); }}
      onPress={(e: GestureResponderEvent) => { if (haptics) haptic.tap(); onPress?.(e); }}
      style={[style, animated]}
    >
      {children}
    </APressable>
  );
}

/** Counts from the previous value to `target` (ease-out), e.g. a points balance or a ticket number. */
export function useCountUp(target: number, durationMs = 700): number {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? target : 0);
  const from = useRef(reduce ? target : 0);
  useEffect(() => {
    if (reduce) { setValue(target); from.current = target; return; }
    const start = from.current;
    const t0 = Date.now();
    let frame = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - t0) / durationMs);
      const v = Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3)));
      setValue(v);
      if (p < 1) frame = requestAnimationFrame(step);
      else from.current = target;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs, reduce]);
  return value;
}

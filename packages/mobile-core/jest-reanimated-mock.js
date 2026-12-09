/**
 * Minimal Reanimated stand-in for Jest. Reanimated 4.7's own mock boots the native
 * initializers and throws under JSReanimated, so tests use this instead: components
 * render statically, animations jump to their final value, reduced motion is on.
 */
const React = require('react');
const { View, Text, Image, ScrollView } = require('react-native');

const chain = () => new Proxy(function layout() {}, { get: (_t, k) => (k === 'build' ? () => () => ({}) : () => chain()) });
const passthrough = (C) => React.forwardRef(({ entering, exiting, layout, ...props }, ref) => React.createElement(C, { ...props, ref }));
const AnimatedView = passthrough(View);

module.exports = {
  __esModule: true,
  default: { View: AnimatedView, Text: passthrough(Text), Image: passthrough(Image), ScrollView: passthrough(ScrollView), createAnimatedComponent: passthrough },
  createAnimatedComponent: passthrough,
  useSharedValue: (v) => React.useRef({ value: v }).current,
  useAnimatedStyle: (fn) => fn(),
  useReducedMotion: () => true,
  withSpring: (v) => v, withTiming: (v) => v, withRepeat: (v) => v, withSequence: (...v) => v[v.length - 1], withDelay: (_d, v) => v,
  cancelAnimation: () => undefined,
  Easing: new Proxy({}, { get: () => () => (x) => x }),
  FadeIn: chain(), FadeOut: chain(), FadeInDown: chain(), ZoomIn: chain(), LinearTransition: chain(),
};

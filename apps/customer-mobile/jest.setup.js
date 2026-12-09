// Reanimated has no native runtime under Jest; see packages/mobile-core/jest-reanimated-mock.js.
jest.mock('react-native-reanimated', () => require('@barber/mobile-core/jest-reanimated-mock'));

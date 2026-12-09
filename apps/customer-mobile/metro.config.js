// Expo's default config detects the pnpm workspace (hoisted node_modules) automatically.
const { getDefaultConfig } = require('expo/metro-config');
module.exports = getDefaultConfig(__dirname);

// Expo's default Metro config plus Sentry's serializer: every bundle gets a
// Debug ID, so crash reports can be matched to their uploaded source maps.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname);

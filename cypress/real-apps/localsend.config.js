const { defineConfig } = require('cypress')
const { cypressNative } = require('../../dist/plugin')

// A Flutter app. The APK is not part of this repository. Download it from
// https://github.com/localsend/localsend/releases (LocalSend-…-android-arm64v8.apk).
module.exports = defineConfig({
  e2e: {
    specPattern: 'cypress/real-apps/localsend.cy.js',
    setupNodeEvents: (on, config) => cypressNative(on, config, {
      appId: 'org.localsend.localsend_app',
      apk: 'cypress/real-apps/localsend.apk',
    }),
  },
})

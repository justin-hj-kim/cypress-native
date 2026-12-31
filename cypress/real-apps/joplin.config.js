const { defineConfig } = require('cypress')
const { cypressNative } = require('../../dist/plugin')

// A React Native app. The APK is not part of this repository. Download it from
// https://github.com/laurent22/joplin-android/releases.
module.exports = defineConfig({
  e2e: {
    specPattern: 'cypress/real-apps/joplin.cy.js',
    setupNodeEvents: (on, config) => cypressNative(on, config, {
      appId: 'net.cozic.joplin',
      apk: 'cypress/real-apps/joplin.apk',
      permissions: 'deny',
    }),
  },
})

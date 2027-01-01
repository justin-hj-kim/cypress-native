const { defineConfig } = require('cypress')
const { cypressNative } = require('../../dist/plugin')

// A Flutter app that shows two-factor codes. The APK is not part of this repository. Download it from
// https://github.com/ente-io/ente/releases (ente-auth-v….apk).
module.exports = defineConfig({
  e2e: {
    specPattern: 'cypress/real-apps/ente.cy.js',
    setupNodeEvents: (on, config) => cypressNative(on, config, {
      appId: 'io.ente.auth.independent',
      apk: 'cypress/real-apps/ente.apk',
    }),
  },
})

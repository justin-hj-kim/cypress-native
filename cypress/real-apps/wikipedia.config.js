const { defineConfig } = require('cypress')
const { cypressNative } = require('../../dist/plugin')

// The APK is not part of this repository. Download it from https://f-droid.org/packages/org.wikipedia/.
module.exports = defineConfig({
  e2e: {
    specPattern: 'cypress/real-apps/wikipedia.cy.js',
    setupNodeEvents: (on, config) => cypressNative(on, config, {
      appId: 'org.wikipedia',
      apk: 'cypress/real-apps/wikipedia.apk',
      permissions: 'deny',
    }),
  },
})

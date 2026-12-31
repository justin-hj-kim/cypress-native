const { defineConfig } = require('cypress')
const { cypressNative } = require('../../dist/plugin')

// Install the app on the emulator first, from https://f-droid.org/packages/org.wikipedia/.
module.exports = defineConfig({
  e2e: {
    specPattern: 'cypress/real-apps/wikipedia.cy.js',
    setupNodeEvents: (on, config) => cypressNative(on, config, { appId: 'org.wikipedia', permissions: 'deny' }),
  },
})

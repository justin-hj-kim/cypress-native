const { defineConfig } = require('cypress')
const { cypressNative } = require('./dist/plugin')

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      return cypressNative(on, config, {
        appId: 'dev.cypressnative.demo',
        apk: 'demo-app/demo.apk',
      })
    },
  },
})

const http = require('node:http')
const { defineConfig } = require('cypress')
const { cypressNative } = require('./dist/plugin')

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      on('task', { slowServer })
      return cypressNative(on, config, {
        appId: 'dev.cypressnative.demo',
        apk: 'demo-app/demo.apk',
      })
    },
  },
})

/** Starts a server that takes `delay` ms to answer. Returns its address as the emulator sees it. */
function slowServer(delay) {
  const server = http.createServer((request, response) => { setTimeout(() => response.end('ok'), delay) }).unref()
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://10.0.2.2:${server.address().port}/`))
  })
}

# Examples

Complete examples for every command. They run against the demo app as part of this repo's tests ([`cypress/e2e/examples.cy.js`](../cypress/e2e/examples.cy.js)), so you can run them and watch what each one does:

```bash
npm run cy:run -- --spec cypress/e2e/examples.cy.js
```

Links such as `cypress-native-demo://page` open a screen of the demo app directly. In your own tests, use your app's deep links or tap your way there.

Each example starts from a freshly opened app:

```js
beforeEach(() => {
  cy.mobile.launchApp()
})
```

- [Find and tap](#find-and-tap)
- [Swipe](#swipe)
- [Wait for slow content](#wait-for-slow-content)
- [Double tap and long press](#double-tap-and-long-press)
- [Type, copy and close the keyboard](#type-copy-and-close-the-keyboard)
- [Permission alerts](#permission-alerts)
- [Location](#location)
- [Photos and files](#photos-and-files)
- [Two-factor codes](#two-factor-codes)
- [Open, close, install and remove apps](#open-close-install-and-remove-apps)
- [Turn the device and take pictures](#turn-the-device-and-take-pictures)

## Find and tap

```js
it('signs in', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByPlaceholder('Password').type('cypress123')
  cy.mobile.hideKeyboard()
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).check()
  cy.mobile.getByRole('button', { name: 'Sign in' }).should('be.enabled').tap()
  cy.mobile.getByText('Welcome, ada@example.com', { exact: true }).should('be.visible')
})
```

```js
it('finds elements in different ways', () => {
  cy.mobile.getByTestId('title').should('have.text', 'Sign in')
  cy.mobile.getByText('Sign in').should('have.length', 2)              // the title and the button
  cy.mobile.getByText('Sign in').first().should('be.visible')          // pick one of several
  cy.mobile.getByRole('button', { name: /^sign in$/i }).should('be.disabled')
  cy.mobile.getByTestId('error').should('not.exist')
})
```

```js
it('ticks and clears a checkbox', () => {
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).check().should('be.checked')
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).uncheck().should('not.be.checked')
})
```

```js
it('taps an icon by its label, then goes back', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByLabel('New message').tap()                            // an icon has no text, only a label
  cy.mobile.getByTestId('status').should('have.text', 'Tapped New message')
  cy.mobile.back()
  cy.mobile.getByTestId('title').should('have.text', 'Sign in')
})
```

## Swipe

Most tests need no swipe command. An element that is off screen is swiped to by itself:

```js
it('reaches elements anywhere on a page without swiping', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByText('Place order').tap()                             // far below, and under a fixed footer
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Place order')
  cy.mobile.getByText('Product 1', { exact: true }).tap()              // back at the top
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Product 1')
})
```

Some things are only found when you say where to look. For a row that moves sideways, swipe that row until the element shows. `swipeUntil()` hands you the element, so you can act on it right away:

```js
it('picks a filter from a carousel', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByTestId('filters').swipeUntil('left', { text: 'Filter 13' }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Filter 13')
})
```

The same goes for a list that is only a part of the page:

```js
it('reads a list inside a page', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByTestId('reviews').swipeUntil('up', { text: 'Review 27' }).should('be.visible')
  cy.mobile.getByTestId('reviews').swipe('down')                       // one swipe back, inside the list
  cy.mobile.getByText('Review 27').should('not.exist')
})
```

`cy.mobile.swipeUntil()`, without an element in front, swipes the main list or page:

```js
it('scrolls a feed that never ends', () => {
  cy.mobile.openUrl('cypress-native-demo://feed')
  cy.mobile.swipeUntil('up', { text: 'Post 75' }, { timeout: 90000 }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Post 75')
  cy.mobile.swipe('down', { distance: 0.3 })                           // move by about a third of what shows
})
```

The target can be `{ text }`, `{ testId }`, `{ label }`, `{ placeholder }` or `{ role, name }`. Add `exact: true` to match the whole text.

## Wait for slow content

**A list that is slow to load more.** At the end of a list, the plugin waits up to 10 seconds while the app shows a spinner or waits for a server. Set `loadTimeout` when yours needs longer, or loads in a way that can't be seen:

```js
it('scrolls a feed that is slow to load more', () => {
  cy.task('slowServer', 4000).then((server) => {
    cy.mobile.openUrl(`cypress-native-demo://feed?server=${encodeURIComponent(server)}`)
  })
  cy.mobile.swipeUntil('up', { text: 'Post 50' }, { loadTimeout: 8000 }).should('be.visible')
})
```

To change it for every test, set it once:

```js
// cypress.config.js
cypressNative(on, config, { appId: 'com.example.app', loadTimeout: 20000 })
```

**A screen that is slow to open.** Wait for something on it, with a longer `timeout`. The test goes on as soon as it shows. A fixed `cy.wait(20000)` always takes the full time, and still fails on the day it takes 21 seconds:

```js
it('waits for something slow to appear', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByText('Welcome', { timeout: 20000 }).should('be.visible')
})
```

## Double tap and long press

```js
it('double-taps to like, and taps to open', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByTestId('photo').doubleTap()
  cy.mobile.getByTestId('status').should('have.text', 'Liked photo')
  cy.mobile.getByTestId('photo').tap()
  cy.mobile.getByTestId('status').should('have.text', 'Opened photo')
})
```

```js
it('opens a menu with a long press', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByText('Order 2', { exact: true }).longPress({ durationMs: 1000 })
  cy.mobile.getByText('Options for Order 2').should('be.visible')
})
```

## Type, copy and close the keyboard

```js
it('edits, copies and pastes text', () => {
  cy.mobile.getByTestId('email').type('ada@example.com').copy()
  cy.mobile.getByTestId('email').type('{selectAll}{del}').should('have.value', '')
  cy.mobile.getByTestId('email').type('Hi ').paste().should('have.value', 'Hi ada@example.com')
  cy.mobile.getByTestId('email').clear().type('grace@example.con{backspace}m').should('have.value', 'grace@example.com')
})
```

`hideKeyboard()` presses Back, which works in most apps. For an app that uses Back for something else, press the keyboard's own Done key:

```js
it('closes the keyboard with its own Done key', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByTestId('search').type('invoices')
  cy.mobile.hideKeyboard({ key: 'enter' })
  cy.mobile.getByTestId('search').should('have.value', 'invoices')
})
```

## Permission alerts

Alerts are allowed by default and never appear. To test the alert itself, ask for it:

```js
it('answers a permission alert', () => {
  cy.mobile.launchApp({ permissions: 'ask' })
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByRole('button', { name: 'Turn on notifications' }).tap()
  cy.mobile.getByRole('button', { name: 'Allow', exact: true }).tap()
  cy.mobile.getByText('Notifications are on').should('be.visible')
})
```

## Location

```js
it('tells the app that the device is somewhere else', () => {
  cy.mobile.setLocation({ latitude: 48.8584, longitude: 2.2945 })
  cy.mobile.openUrl('cypress-native-demo://location')
  cy.mobile.getByTestId('gps').should('have.text', 'gps: 48.8584, 2.2945')
})
```

## Photos and files

Android's own pickers are screens like any other, so the test taps its way through them.

```js
it('chooses a photo from the library', () => {
  cy.mobile.addFile('cypress/fixtures/receipt.png')
  cy.mobile.openUrl('cypress-native-demo://files')
  cy.mobile.getByText('Choose photo').tap()
  cy.mobile.getByLabel('Photo taken on').first().tap()                 // the newest one comes first
  cy.mobile.getByText('Done').tap()
  cy.mobile.getByTestId('status').should('contain.text', '6790 bytes, image/png')
})
```

```js
it('chooses a document by its name', () => {
  cy.mobile.addFile("cypress/fixtures/order's list.csv")
  cy.mobile.openUrl('cypress-native-demo://files')
  cy.mobile.getByText('Choose document').tap()
  cy.mobile.getByText("order's list.csv").tap()
  cy.mobile.getByTestId('status').should('contain.text', "Chose order's list.csv")
})
```

## Camera

Works on emulators. To scan a QR code, save it as a picture in your project. The app sees it the moment it opens the camera, and a new picture replaces it while the camera is open.

```js
it('shows a picture to the camera', () => {
  cy.mobile.setCamera('cypress/fixtures/colors.png')
  cy.mobile.openUrl('cypress-native-demo://camera')
  cy.mobile.getByTestId('status').should('have.text', 'Sees red, green, blue, white')
})
```

## Offline

Every network goes at once, as in airplane mode. The next test starts online again.

```js
it('tests the app without a connection', () => {
  const server = window.top.location.port                              // something for the demo app to load
  cy.mobile.openUrl(`cypress-native-demo://network?port=${server}`)
  cy.mobile.setOffline()                                               // returns once the device is really offline
  cy.mobile.getByText('Load', { exact: true }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'No connection')
  cy.mobile.setOffline(false)
  cy.mobile.getByText('Load', { exact: true }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'Loaded')
})
```

## Fingerprint

No PIN and no setup on the device. The next test starts without the fingerprint again. The README lists which apps need more than this.

```js
it('signs in with a fingerprint', () => {
  cy.mobile.addFingerprint()                                           // before the app looks for one
  cy.mobile.openUrl('cypress-native-demo://fingerprint')
  cy.mobile.getByText('Unlock', { exact: true }).tap()
  cy.mobile.touchFingerprint({ match: false })                         // a finger that the device does not know
  cy.mobile.getByText('Not recognized').should('be.visible')
  cy.mobile.touchFingerprint()                                         // waits until the app asks
  cy.mobile.getByTestId('status').should('have.text', 'Unlocked')
})
```

## Notifications

Real push notifications arrive as they would for your users, so have your server send one, for example with `cy.request()`. Then find it and tap it like anything else. A notification that appears over the app can be tapped there too.

```js
it('opens the app from a notification', () => {
  cy.mobile.openUrl('cypress-native-demo://notifications')
  cy.mobile.getByText('News', { exact: true }).tap()                   // the demo app sends itself one
  cy.mobile.openNotifications()
  cy.mobile.getByText('Ten new articles').tap()
  cy.mobile.getByTestId('status').should('have.text', 'Opened quiet')
})
```

## Language

Only this app changes, not the device. The next test starts in the device's own language again. To run every test in one language, set the `language` option in your config.

```js
it('starts the app in another language', () => {
  cy.mobile.launchApp({ language: 'fr' })
  cy.mobile.openUrl('cypress-native-demo://language')
  cy.mobile.getByTestId('status').should('have.text', 'Bonjour')
})
```

## Two-factor codes

Use a test account, and keep its secret out of your repository, for example in `Cypress.env()`.

```js
it('types the code that an authenticator app would show', () => {
  cy.mobile.totp('JBSW Y3DP EHPK 3PXP').then((code) => {               // the setup key of a test account
    cy.mobile.getByTestId('email').type(code).should('have.value', code)
  })
})
```

## Open, close, install and remove apps

`launchApp()`, `terminateApp()` and `uninstallApp()` take an app id. Without one they use the `appId` option from your config, never just whichever app happens to be on the screen.

```js
it('closes the app and opens it again', () => {
  cy.mobile.terminateApp()                                             // your app, from the appId option
  cy.mobile.launchApp()                                                // same test, so its data is still there
  cy.mobile.getByTestId('title').should('be.visible')
  cy.mobile.home()
  cy.mobile.getByTestId('title').should('not.exist')
})
```

```js
it('removes the app and installs it again', () => {
  cy.mobile.uninstallApp('dev.cypressnative.demo')                     // or uninstallApp() for the appId option
  cy.mobile.installApp('demo-app/demo.apk')
  cy.mobile.launchApp('dev.cypressnative.demo')
  cy.mobile.getByTestId('title').should('be.visible')
})
```

## Turn the device and take pictures

```js
it('turns the device and takes a picture', () => {
  cy.mobile.rotate('landscape')
  cy.mobile.getByTestId('title').should('be.visible')
  cy.mobile.screenshot('sign-in-landscape')                            // cypress/screenshots/sign-in-landscape.png
  cy.mobile.rotate('portrait')
})
```

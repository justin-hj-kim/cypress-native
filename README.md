# cypress-native

Test native mobile apps with Cypress. It drives an Android emulator through adb, without Appium.

> Proof of concept. Android only, and not published to npm.

```js
beforeEach(() => {
  cy.mobile.launchApp()
})

it('signs in', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByText('Welcome').should('be.visible')
})
```

The device screen appears in the Cypress app pane, and you can step back through it in the command log.

## Try the demo

You need Node 20 or later, and Android Studio with one emulator created. The emulator starts by itself if it isn't running.

```bash
npm install
npm run build:demo
npm run cy:open
```

`npm run cy:run` runs the same tests without the Cypress window.

## Test your own app

```js
// cypress.config.js
const { defineConfig } = require('cypress')
const { cypressNative } = require('cypress-native/plugin')

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      return cypressNative(on, config, { appId: 'com.example.app', apk: 'path/to/app.apk' })
    },
  },
})
```

```js
// cypress/support/e2e.js
import 'cypress-native/support'
```

| Option | What it does |
|---|---|
| `appId` | App that `launchApp()` opens by default |
| `apk` | Installed once per run, before the first launch |
| `device` | adb serial to use. Required for a physical phone, so one is never picked by accident |
| `avd` | Emulator to use by name, started if it isn't running. Needed when several are running. Otherwise the running one, or your first one, is used |
| `permissions` | Answers permission alerts before they appear: `'allow'` (default), `'deny'` or `'ask'`. See below |
| `autoSwipe` | Swipes to an element by itself (default). `false` turns it off; `{ timeout: 40000 }` changes the 20 seconds one search may take. See below |
| `hideKeyboardKey` | What `hideKeyboard()` presses: `'back'` (default), `'escape'` or `'enter'` |
| `animations` | `true` leaves device animations on. By default they are off on emulators during a run and restored afterwards |
| `driver` | Replaces the Android driver, for example with one for a device cloud |

To run two suites side by side, give each its own emulator with adb's usual `ANDROID_SERIAL` variable:

```bash
ANDROID_SERIAL=emulator-5554 npx cypress run --spec cypress/e2e/login.cy.js
```

## Clean state and permission alerts

**Every test starts clean.** The first `launchApp()` in each test wipes the app's data and permissions, the way Cypress clears cookies between tests. Later launches in the same test keep the data, so you can test reopening the app. Pass `{ clearState: false }` to keep data between tests, or set Cypress's `testIsolation: false`.

**Permission alerts don't interrupt tests.** By default every permission is allowed before the app starts, so Android never asks. Set one answer for everything, or one per kind:

```js
cypressNative(on, config, {
  appId: 'com.example.app',
  permissions: { notifications: 'deny', location: 'allow' }, // anything left out is asked about
})
```

To test the alert itself, use `'ask'` for that launch and tap it like any other button:

```js
cy.mobile.launchApp({ permissions: 'ask' })
cy.mobile.getByRole('button', { name: 'Allow', exact: true }).tap()
```

Kinds: `notifications`, `location`, `camera`, `microphone`, `contacts`, `calendar`, `photos`, `bluetooth`, `motion`. This covers Android's permission alerts only. Pop-ups an app draws itself, such as promotions, are part of the app, so the test has to close them.

## Swiping

Directions are the way the finger moves: `up` shows what is further down.

**Usually you don't swipe at all.** The plugin does it when an element can't be reached:

```js
cy.mobile.getByText('Place order').tap()               // off screen, or under a fixed footer
cy.mobile.getByText('Order 38').should('be.visible')   // a row the list has not loaded yet
```

- **The element exists but is off screen or covered:** it is moved into view before the action.
- **The element doesn't exist yet:** once it has been missing from a quiet screen for a second, the main list is swiped to its end, then back to its start. It stops there, or after 20 seconds.
- **Never** for `should('not.exist')`, `should('have.length', 0)` or `should(callback)`, where the element may be meant to be absent.

Pass `{ autoSwipe: false }` to a `getBy` command or an action to keep the page where it is.

**Swipe yourself** for a list inside the page, a row that moves sideways, or a feed that never ends:

```js
cy.mobile.getByTestId('filters').swipeUntil('left', { text: 'Shoes' }).tap()
cy.mobile.getByTestId('reviews').swipe('up')
cy.mobile.swipeUntil('up', { text: 'Post 75' }, { timeout: 90000 })
```

`swipeUntil()` goes one way until the element can be tapped, then yields it. It fails when the list ends, or after 60 seconds. It starts at once, so it is also faster than waiting for the automatic search.

Swipes start on a spot that belongs to the list, not on a header, footer or floating button. They slow down before letting go, so the list doesn't fly on and skip rows.

## Supported commands

### Find an element

| Command | Finds by (on Android) |
|---|---|
| `cy.mobile.getByTestId()` | `resource-id`, without the package name. In Compose, set `testTagsAsResourceId` |
| `cy.mobile.getByRole()` | the native widget type, as an ARIA role such as `button`, `textbox` or `checkbox` |
| `cy.mobile.getByText()` | the text |
| `cy.mobile.getByLabel()` | `contentDescription` |
| `cy.mobile.getByPlaceholder()` | `hint` |

They retry like any Cypress query. Text matches in part, like `cy.contains()`. Pass `{ exact: true }` for the whole text.

### Act on an element

| Command | What it does |
|---|---|
| `.tap()` or `.click()` | Taps it |
| `.longPress()` | Presses and holds. `{ durationMs: 800 }` by default |
| `.swipe(direction)` | Swipes across it, such as a row of cards or a list inside the page |
| `.swipeUntil(direction, target)` | Swipes it until the target inside it can be tapped. Yields the target |
| `.type()` | Types into it. Supports `{enter}`, `{backspace}`, `{del}` and `{selectAll}` |
| `.clear()` | Empties a text field |
| `.check()`, `.uncheck()` | Sets a checkbox or switch |
| `.copy()` | Copies all of its text to the device's clipboard |
| `.paste()` | Pastes the clipboard into a text field, after what it already holds |

Actions fail if something covers the element and it can't be moved clear. Pass `{ force: true }` to touch that spot anyway.

### Control the device

| Command | What it does |
|---|---|
| `cy.mobile.launchApp()`, `terminateApp()` | Starts or closes the app |
| `cy.mobile.installApp(path)`, `uninstallApp()` | Installs an `.apk` file, or removes the app |
| `cy.mobile.openUrl(url)` | Opens a link or deep link |
| `cy.mobile.swipe(direction)` | Swipes the main list or page. `{ distance: 0.7 }` of what shows by default |
| `cy.mobile.swipeUntil(direction, target)` | Swipes the main list or page until the target can be tapped. Yields the target |
| `cy.mobile.rotate('landscape')` | Turns the device, and the Cypress app pane with it. Each test starts in portrait |
| `cy.mobile.hideKeyboard()` | Closes the keyboard, if there is one. Presses Back, which reaches only the keyboard. For apps where that doesn't work, pass `{ key: 'escape' }` or `{ key: 'enter' }`. Either can also leave the screen or submit a form |
| `cy.mobile.back()`, `home()` | Presses Back or Home |
| `cy.mobile.screenshot(name)` | Saves a full-size picture of the device |

App commands use the `appId` option unless you pass another app id.

### Standard Cypress commands

- **Work as usual:** `cy.get()` and `cy.contains()`, commands that narrow a selection such as `.first()`, `.eq()` and `.filter()`, and `.should()`, `.then()` and `.as()`. Text fields use `have.value`; everything else uses `have.text`.
- **Not supported on device elements:** `.dblclick()`, `.rightclick()`, `.trigger()`, `.select()`, `.selectFile()`, `.focus()`, `.blur()`, `.submit()`, `.scrollIntoView()` and `.scrollTo()`. They fail with a message that says so, instead of passing without touching the device.

## How it works

```
Cypress test  ->  plugin (Node)  ->  adb  ->  helper on the device
 (browser)         waits, retries              reads the screen, sends touches
```

- **The helper** (`android-helper/`) is a small Java program that adb starts on the device. Nothing is installed. It stays running, so reading the screen takes milliseconds instead of the seconds that `adb shell uiautomator dump` needs.
- **The plugin** (`src/session.ts`) waits until an element is visible, enabled, still and not covered before touching it. `src/swiper.ts` swipes to it.
- **The mirror** (`src/support/mirror.ts`) places an invisible page element over each native element in the Cypress app pane. That is why normal Cypress assertions and time travel work.
- **`MobileDriver`** (`src/driver/types.ts`) is the interface a platform implements. iOS simulators and device clouds would be new drivers, with no change to tests.

## Known limits

- Only `.apk` files can be installed. Apps split into several files (`.xapk`, `.apks`, `.apkm`) are not supported.
- Automatic swiping searches the main list only. Other lists on the screen are named in the error, for you to use `.swipeUntil()` on.
- Fixed headers inside web content can't be told apart from what is under them, because Android doesn't say which is in front.
- `cy.get()` and `cy.contains()` don't search a list. The `cy.mobile.getBy` commands do.
- One device per Cypress process.
- Web content inside the app (webviews) is read like native elements: text, labels and roles work, CSS selectors do not.
- Android's own copy and paste menu can't be tapped, because the system does not expose its buttons (seen on API 37). Use `.copy()` and `.paste()`.
- An app can refuse to let its text be copied, and passwords never can be. `.copy()` then fails and says why.
- Tested on one emulator only: Android API 37 on an Apple silicon Mac.

## Working on this repo

```bash
npm run test:unit      # no device needed
npm run cy:run         # demo tests on the emulator
npm run cy:must-fail   # every test here must fail; proves the checks are real
npm run cy:wikipedia   # tests against a real app, see below
npm run build:helper   # after changing android-helper/
```

`cypress/real-apps/` runs against the real [Wikipedia app](https://f-droid.org/packages/org.wikipedia/), whose content changes daily. To run it, download the APK from that page and save it as `cypress/real-apps/wikipedia.apk`. The tests install it.

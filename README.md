# cypress-native

Test native mobile apps with Cypress. It drives an Android emulator through adb, without Appium.

> Proof of concept. Android only, and not published to npm.

```js
beforeEach(() => {
  cy.mobile.launchApp({ clearState: true })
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
| `animations` | `true` leaves device animations on. By default they are off on emulators during a run and restored afterwards |
| `driver` | Replaces the Android driver, for example with one for a device cloud |

To run two suites side by side, give each its own emulator with adb's usual `ANDROID_SERIAL` variable:

```bash
ANDROID_SERIAL=emulator-5554 npx cypress run --spec cypress/e2e/login.cy.js
```

## Commands

**Find** (retries like any Cypress query):
`cy.mobile.getByTestId()`, `getByRole()`, `getByText()`, `getByLabel()`, `getByPlaceholder()`

| | Reads on Android |
|---|---|
| test ID | `resource-id`, without the package name. In Compose, set `testTagsAsResourceId` |
| label | `contentDescription` |
| placeholder | `hint` |
| role | the native widget type, as an ARIA role such as `button`, `textbox` or `checkbox` |

Text matches in part, like `cy.contains()`. Pass `{ exact: true }` for the whole text.

**Act on an element:** `.tap()` (or `.click()`), `.longPress()`, `.type()`, `.clear()`, `.check()`, `.uncheck()`

**Control the device:** `cy.mobile.launchApp()`, `terminateApp()`, `installApp()`, `openUrl()`, `swipe()`, `back()`, `home()`, `hideKeyboard()`, `screenshot()`

**Check:** ordinary Cypress assertions, such as `be.visible`, `be.disabled`, `be.checked`, `have.text`, `have.value` and `not.exist`. Text fields use `have.value`; everything else uses `have.text`.

## How it works

```
Cypress test  ->  plugin (Node)  ->  adb  ->  helper on the device
 (browser)         waits, retries              reads the screen, sends touches
```

- **The helper** (`android-helper/`) is a small Java program that adb starts on the device. Nothing is installed. It stays running, so reading the screen takes milliseconds instead of the seconds that `adb shell uiautomator dump` needs.
- **The plugin** (`src/session.ts`) waits until an element is visible, enabled, still and not under the keyboard before touching it.
- **The mirror** (`src/support/mirror.ts`) places an invisible page element over each native element in the Cypress app pane. That is why normal Cypress assertions and time travel work.
- **`MobileDriver`** (`src/driver/types.ts`) is the interface a platform implements. iOS simulators and device clouds would be new drivers, with no change to tests.

## Known limits

- One device per Cypress process, in portrait. Rotation is not handled.
- Web content inside the app (webviews) is not readable as a web page.
- Commands that make no sense on a device element yet, such as `.trigger()` or `.select()`, fail with a clear message.
- Android's own copy and paste menu shows on screen, but its buttons can't be found. The system does not expose them (seen on API 37).
- Only elements on the screen exist. Use `cy.mobile.swipe()` to reach the rest of a list.
- Tested on one emulator only: Android API 37 on an Apple silicon Mac.

## Working on this repo

```bash
npm run test:unit      # no device needed
npm run cy:run         # demo tests on the emulator
npm run cy:must-fail   # every test here must fail; proves the checks are real
npm run build:helper   # after changing android-helper/
```

## Credits

The approach was inspired by [Mobilewright](https://github.com/mobile-next/mobilewright). No code from it or from `mobilecli` is used here.

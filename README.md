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
| `language` | Language that apps start in, such as `'fr'` or `'pt-BR'`. The device's own by default. See [language](#language) |
| `autoSwipe` | Swipes to an element by itself (default). `false` turns it off; `{ timeout: 40000 }` changes the 20 seconds one search may take. See below |
| `loadTimeout` | How long the end of a list may take to load more, in milliseconds. See [Lists that load more](#lists-that-load-more) |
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
cy.mobile.launchApp({ permissions: 'ask' }) // asks again, even if an earlier launch allowed it
cy.mobile.getByRole('button', { name: 'Allow', exact: true }).tap()
```

Kinds: `notifications`, `location`, `camera`, `microphone`, `contacts`, `calendar`, `photos`, `bluetooth`, `motion`. This covers Android's permission alerts only. Pop-ups an app draws itself, such as promotions, are part of the app, so the test has to close them.

## Swiping

Complete examples are in [docs/examples.md](docs/examples.md#swipe). Directions are the way the finger moves: `up` shows what is further down.

**Usually you don't swipe at all.** The plugin does it when an element can't be reached:

```js
cy.mobile.getByText('Place order').tap()               // off screen, or under a fixed footer
cy.mobile.getByText('Order 38').should('be.visible')   // a row the list has not loaded yet
```

- **The element exists but is off screen or covered:** it is moved into view before the action.
- **The element doesn't exist yet:** once it has been missing from a quiet screen for a second, the [main list](#which-list-is-swiped) is swiped to its end, then back to its start. It stops there, or after 20 seconds.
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

### Which list is swiped

Android reports which parts of a screen can be swiped, in any app. The plugin uses that and never looks for particular names or layouts. When you don't say which list you mean, it takes the **main list**: the one that covers the most of the screen, in the window in front. A page that scrolls counts as a list too.

Everything else that can be swiped is left alone: a carousel, a list inside the page, or the narrower of two lists side by side. If an element isn't found, the error names the others that are on the screen at that moment, so you know where to point `.swipeUntil()`.

### Lists that load more

At the end of a list, the plugin waits in case more is loading:

| What it sees | How long it waits |
|---|---|
| A spinner in the list, or the app waiting for a server | Up to 10 seconds |
| A server that has just answered | 2 seconds |
| Neither | 1 second |

It goes on as soon as more rows show. Whether the app waits for a server comes from Android's own count of what each app sends and receives, so it works without a spinner. An app that sends other things in the background, such as analytics, can make the real end of a list take up to 10 seconds too.

Set `loadTimeout` to decide for yourself, for one command or as a plugin option for all of them. It then always waits that long at the end of a list:

```js
cy.mobile.swipeUntil('up', { text: 'Post 75' }, { loadTimeout: 20000 })
```

## Supported commands

Every command has a complete example in [docs/examples.md](docs/examples.md).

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
| `.doubleTap()` or `.dblclick()` | Taps it twice, quickly enough to count as one gesture |
| `.longPress()` | Presses and holds. `{ durationMs: 800 }` by default |
| `.swipe(direction)` | Swipes across it, such as a row of cards or a list inside the page |
| `.swipeUntil(direction, target)` | Swipes it until the target inside it can be tapped, such as `.swipeUntil('left', { text: 'Shoes' })`. Yields the target |
| `.type()` | Types into it, after what it already holds. Supports `{enter}`, `{backspace}`, `{del}` and `{selectAll}` |
| `.clear()` | Empties a text field |
| `.check()`, `.uncheck()` | Sets a checkbox or switch |
| `.copy()` | Copies all of its text to the device's clipboard |
| `.paste()` | Pastes the clipboard into a text field, after what it already holds |

Actions fail if something covers the element and it can't be moved clear. Pass `{ force: true }` to touch that spot anyway.

### Control the device

| Command | What it does |
|---|---|
| `cy.mobile.launchApp(appId?, options?)` | Starts the app. Options: `clearState`, `permissions` and `language` |
| `cy.mobile.terminateApp(appId?)` | Closes the app |
| `cy.mobile.installApp(path)` | Installs an `.apk` file |
| `cy.mobile.uninstallApp(appId?)` | Removes the app and its data |
| `cy.mobile.openUrl(url)` | Opens a link or deep link |
| `cy.mobile.swipe(direction)` | Swipes the main list or page. `{ distance: 0.7 }` of what shows by default |
| `cy.mobile.swipeUntil(direction, target)` | Swipes the main list or page until the target can be tapped. Yields the target |
| `cy.mobile.rotate('landscape')` | Turns the device to `'landscape'` or `'portrait'`, and the Cypress app pane with it. The next test starts the way the device was at first |
| `cy.mobile.setLocation({ latitude, longitude })` | Tells apps that the device's GPS is there. Call it again to move. The next test starts at the real location. Doesn't change where the internet connection comes from, see [location](#location) |
| `cy.mobile.addFile(path)` | Puts a file from your project on the device, for the app to pick. Photos and videos go with the camera's, anything else to Downloads. The next test starts without it |
| `cy.mobile.setCamera(path)` | Shows a picture from your project to the back camera, such as a QR code. Emulators only. See [camera](#camera) |
| `cy.mobile.setOffline()` | Cuts the device off from every network. `setOffline(false)` connects it again, and so does the next test. See [offline](#offline) |
| `cy.mobile.addFingerprint()` | Gives the device a fingerprint, for apps that let people sign in with one. The next test starts without it. See [fingerprint](#fingerprint) |
| `cy.mobile.touchFingerprint()` | Waits until an app asks for a fingerprint, then touches the sensor. `{ match: false }` is a finger the device doesn't know |
| `cy.mobile.openNotifications()` | Opens the list of notifications, to find and tap them like anything else. See [notifications](#notifications) |
| `cy.mobile.totp(secret, options?)` | Yields the two-factor code that an authenticator app would show. See [two-factor codes](#two-factor-codes) |
| `cy.mobile.hideKeyboard()` | Closes the keyboard, if there is one. Presses Back, which reaches only the keyboard. For apps where that doesn't work, pass `{ key: 'enter' }` to tap Done (or Next, or Search) on the keyboard itself, or `{ key: 'escape' }`. Either can also submit a form or leave the screen |
| `cy.mobile.back()`, `home()` | Presses Back or Home |
| `cy.mobile.screenshot(name)` | Saves a full-size picture of the device |

`appId?` means you can leave it out. The command then uses the `appId` option from your config, never whichever app happens to be on the screen.

### Location

There are two ways an app can tell where someone is, and `cy.mobile.setLocation()` changes only the first:

| | Where it comes from | After `setLocation()` |
|---|---|---|
| Device location | GPS, Wi-Fi and cell towers. What an app gets after someone allows location | Changed, also for web pages inside the app |
| IP location | The address of the internet connection, looked up by a server. Used for things like the country of a store, prices, or blocking a region | **Not changed.** The server still sees where the device really is |

To test the second, send the device's traffic through a VPN or proxy in that country. An app that compares the two can notice that they don't match.

### Camera

```js
cy.mobile.setCamera('cypress/fixtures/qr.png')
cy.mobile.getByRole('button', { name: 'Scan a QR code' }).tap()
```

Works before or while the app has the camera open. The next test starts without the picture. PNG, JPEG, WebP and SVG all work.

- **The app sees a picture lying on a wooden table**, because the emulator's camera films a virtual room. That's fine for QR codes, receipts and documents. The picture fills about 40% of the width, because many scanners only look at the middle. Small print can get lost.
- **Emulators only.** A real device films what is in front of it, so the command fails there and says so.
- **The back camera only.** The front camera always shows the emulator's own test picture, so selfies and face checks can't be tested this way.
- The emulator has to have its back camera set to **VirtualScene**, as new ones in Android Studio do. If not, the error says where to change it.
- **Right after the camera opens, the picture can be black or missing for up to half a second.** That's a fault in the emulator. The plugin sends the picture again once the camera is open, which [brings it back](docs/how-it-works.md#the-black-square-why-the-camera-picture-is-sent-again). Scanners just keep looking, but wait a second before taking a photo.
- To an app, the device lies flat on its back while it sees the picture. That only matters if the app uses motion sensors.

### Offline

```js
cy.mobile.setOffline()
cy.mobile.getByText('Cannot connect to internet').should('be.visible')
cy.mobile.setOffline(false)
cy.mobile.getByRole('button', { name: 'Retry' }).tap()
```

Works before the app starts or while it runs, and apps notice it the way they do in airplane mode. The command waits until the device is really offline, or really back. Going offline usually takes under a second, coming back about 4 seconds.

- **The whole device goes offline**, not just your app. That includes servers on your computer that the app uses.
- **It's all or nothing.** A slow connection, or one server that is down, can't be tested this way.
- **Not for a device that is connected over Wi-Fi**, as some device clouds do, because it would cut off Cypress too. The command then fails before changing anything. A cable or an emulator is fine.

### Language

```js
cy.mobile.launchApp({ language: 'fr' })
```

Only the app changes, not the device. Later launches in the same test keep the language, and the next test starts in the device's own again. Use the `language` option in your config to run every test in one.

- **Needs Android 13 or newer.** Older versions can only change the whole device, so the command fails there and says so.
- **It works like the language setting Android has for each app.** An app that picks its language in another way, such as from your account or the country of your connection, doesn't change.
- Texts the app has no translation for stay in its default language. Android's own parts, such as permission alerts and the keyboard, stay in the device's language.
- Find elements by test id where you can, and the same test works in every language.

### Fingerprint

```js
cy.mobile.addFingerprint()                              // before the app checks for one
cy.mobile.launchApp()
cy.mobile.touchFingerprint({ match: false })            // "Not recognized"
cy.mobile.touchFingerprint()
```

Nothing has to be set up on the device, not even a PIN. Android's own prompt can be read and tapped too, such as its "Use password" button.

Some apps, banking apps above all, keep a key that only the sensor itself can unlock. They need one more step:

| The app | A simulated finger (default) | A real finger on the emulator |
|---|---|---|
| Only asks whether the finger was right | Works | Works |
| Unlocks a key with it | **Doesn't work.** The prompt closes, but the key stays locked | Works |

To put a real finger on an emulator, once: open its Settings, search for "fingerprint", and follow the steps. Touch the sensor in the emulator's own window, under **Extended controls > Fingerprint**, with **Finger 1**. The plugin sees that it is there, uses it from then on, and never removes it. A test for an app *without* a fingerprint then needs another emulator.

- **A physical device with a real fingerprint is refused**, because simulating one would delete it. Use a device without one. This hasn't been tried on a physical device yet.
- **Needs Android 12 or newer**, and a device with a fingerprint sensor. Otherwise the command fails and says so.
- Face unlock isn't supported.

### Notifications

```js
cy.request('POST', 'https://staging.example.com/send-push', { to: 'ada@example.com' }) // your own server
cy.mobile.openNotifications()
cy.mobile.getByText('Your order has shipped').tap()
```

**The plugin reads and taps notifications, but it can't send one for your app.** Android only lets Google's own service deliver a push message. So let your server send a real one, as it does for your users. Notifications that the app makes itself, such as reminders, just appear.

- A notification that slides over the app can be found and tapped there too. Android ignores touches on it for its first 0.7 seconds, and commands wait for that. It covers what is under it for 5 to 6 seconds. If that is in the way, swipe it off sideways: `cy.mobile.getByText('Ada').swipe('right')`. Not up, because Android then holds back that app's next ones for a while.
- Newer versions of Android stop sliding notifications in for a while after many of them, and after airplane mode. On emulators, the plugin turns that off during a run and restores it afterwards. On a physical device, use `openNotifications()`, because they are always in the list.
- A whole notification counts as one button that contains all its texts. For a button on it, use `getByText('Reply')` rather than `getByRole('button', { name: 'Reply' })`, which finds both.
- The list also shows notifications from other apps and from Android. Your app's own are gone at the start of each test, with the rest of its data.
- Opening the app or a link closes the list, and so does the next test.

### Two-factor codes

```js
cy.mobile.totp(Cypress.env('totpSecret')).then((code) => {
  cy.mobile.getByTestId('code').type(code)
})
cy.mobile.totp(secret, { digits: 8, period: 60, algorithm: 'SHA256' })
```

| Option | Default | |
|---|---|---|
| `digits` | `6` | Length of the code |
| `period` | `30` | Seconds that a code is valid |
| `algorithm` | `'SHA1'` | Or `'SHA256'`, `'SHA512'` |
| `minSecondsLeft` | `5` | If the code has less time left than this, waits for the next one, so it doesn't expire while it is typed |

**The secret has to be base32**, like the setup key a service shows under its QR code. Spaces, dashes and lowercase are fine. If you have the raw secret from your own server, base32-encode it first. A raw secret that happens to use only the letters A to Z and digits 2 to 7 looks like base32, so it gives a wrong code instead of an error.

The Cypress log shows the code, never the secret.

### Flutter apps

Flutter draws the whole screen itself, but it also describes it to screen readers, and that is what the plugin reads. Buttons, text fields, switches, lists, dialogs and menus can all be found and used. There is nothing to set up.

What helps, in the app's own code:

| In the app | In the test |
|---|---|
| `Semantics(identifier: 'save')` | `cy.mobile.getByTestId('save')`. A widget's `Key` is not visible from outside the app |
| `tooltip:` on an icon button, or `Semantics(label:)` | `cy.mobile.getByRole('button', { name: 'Favorites' })`. Without either, an icon button has no name |
| `MergeSemantics` around a switch and its text | `cy.mobile.getByRole('switch', { name: 'Dark mode' })`. Without it, the switch often has no name, and only its position is left: `cy.mobile.getByRole('switch').eq(1)` |

Flutter often joins the texts of a card or row into one. `getByText('Theme')` can then find the whole card, so check it with `.should('contain.text', …)`.

### Standard Cypress commands

- **Work as usual:** `cy.get()` and `cy.contains()`, commands that narrow a selection such as `.first()`, `.eq()` and `.filter()`, and `.should()`, `.then()` and `.as()`. Text fields use `have.value`; everything else uses `have.text`.
- **Not supported on device elements:** `.rightclick()`, `.trigger()`, `.select()`, `.selectFile()`, `.focus()`, `.blur()`, `.submit()`, `.scrollIntoView()` and `.scrollTo()`. They fail with a message that says so, instead of passing without touching the device.

## How it works

```
Cypress test  ->  plugin (Node)  ->  adb  ->  helper on the device
 (browser)         waits, retries              reads the screen, sends touches
```

- **The helper** (`android-helper/`) is a small Java program that adb starts on the device. Nothing is installed. It stays running, so reading the screen takes milliseconds instead of the seconds that `adb shell uiautomator dump` needs.
- **The plugin** (`src/session.ts`) waits until an element is visible, enabled, still and not covered before touching it. `src/swiper.ts` swipes to it.
- **The mirror** (`src/support/mirror.ts`) places an invisible page element over each native element in the Cypress app pane. That is why normal Cypress assertions and time travel work.
- **`MobileDriver`** (`src/driver/types.ts`) is the interface a platform implements. iOS simulators and device clouds would be new drivers, with no change to tests.

How each decision is made, why, and where it stops is in [docs/how-it-works.md](docs/how-it-works.md): which list is swiped, how slow feeds are recognized, and what happens in web content.

## Known limits

- Only `.apk` files can be installed. Apps split into several files (`.xapk`, `.apks`, `.apkm`) are not supported.
- Automatic swiping searches the main list only. Other lists on the screen are named in the error, for you to use `.swipeUntil()` on.
- Inside web content, Android doesn't say what is in front. Where two elements overlap there, the plugin moves the one you want to the middle of the screen first. If it can't be moved clear, the tap can land on the element in front.
- `cy.get()` and `cy.contains()` don't search a list. The `cy.mobile.getBy` commands do.
- One device per Cypress process.
- Web content inside the app (webviews) is read like native elements: text, labels and roles work, CSS selectors do not.
- Android's own copy and paste menu can't be tapped, because the system does not expose its buttons (seen on API 37). Use `.copy()` and `.paste()`.
- In many React Native apps, the first tap on a list while the keyboard is open only closes the keyboard, for people too. Call `cy.mobile.hideKeyboard()` before it. When a tap seems to have done nothing else, the Cypress log says so next to it.
- An app can forbid pictures of its screen, as banking and authenticator apps do. Cypress and `cy.mobile.screenshot()` then show black, and it can't be turned off from outside the app. Finding, tapping, typing and assertions still work.
- Things drawn without a description for screen readers can't be found: games, maps, charts, and Flutter's `CustomPaint` without `Semantics`.
- Flutter doesn't say what is in front, so the limit on overlapping web content applies there too.
- An app can refuse to let its text be copied, and passwords never can be. `.copy()` then fails and says why.
- The network signal for loading lists was only tried on Android API 37. Where a device doesn't provide it, the end of a list without a spinner gets 3 seconds instead of 1.
- `hideKeyboard({ key: 'enter' })` finds the Done key on Google's keyboard. With another keyboard it sends a plain Enter, which may not close it.
- Tested on emulators only: phones and tablets with Android API 37, on an Apple silicon Mac.
- An app can see that a location is simulated, and some, such as banking apps, refuse it.
- In a Flutter app, typing into a field low on the page can fail now and then with "it did not take focus when tapped", when the keyboard opens or closes at that moment. Call `cy.mobile.hideKeyboard()` before it.
- In some Flutter apps, a switch and its text are one wide element, but only the switch itself reacts to a touch. Taps go to the middle, so they do nothing there (seen in Ente Auth's settings).
- `cy.mobile.addFile()` doesn't replace a file that was already on the device. It fails, so rename yours.
- With `testIsolation: false`, a location, added files, a camera picture, a fingerprint and offline mode stay until Cypress closes.
- With two apps side by side on a tablet, only the one opened or touched last is searched.

## Working on this repo

Read [docs/how-it-works.md](docs/how-it-works.md) first. It is written for people and AI assistants alike.

```bash
npm run test:unit      # no device needed
npm run cy:run         # demo tests on the emulator
npm run cy:must-fail   # every test here must fail; proves the checks are real
npm run cy:wikipedia   # tests against real apps, see below
npm run cy:joplin
npm run cy:ente
npm run cy:localsend
npm run build:helper   # after changing android-helper/
npm run build:demo     # after changing demo-app/
```

`cypress/real-apps/` runs against real apps. Download the APK and save it there under the name below. The tests install it.

| App | Save as | Why this one |
|---|---|---|
| [Wikipedia](https://f-droid.org/packages/org.wikipedia/) | `wikipedia.apk` | Its content changes daily, and articles are web pages |
| [Joplin](https://github.com/laurent22/joplin-android/releases), a notes app | `joplin.apk` | Built with React Native, with a web editor. Works offline and without an account |
| [Ente Auth](https://github.com/ente-io/ente/releases), an authenticator | `ente.apk` | Built with Flutter. Shows two-factor codes to compare `cy.mobile.totp()` with, and forbids pictures of its screen |
| [LocalSend](https://github.com/localsend/localsend/releases), for sharing files | `localsend.apk` | Built with Flutter. Settings, dialogs and a very long page |

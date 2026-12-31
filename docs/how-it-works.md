# How it works, and where it stops

For anyone changing this code, people and AI assistants alike. It explains how each decision is made, why, and what it can't do. The [README](../README.md) is for people writing tests, and [examples.md](examples.md) shows every command.

Update this page in the same commit as the behavior it describes. Numbers are named after the constant that holds them, so search for the name.

- [The parts](#the-parts)
- [What the plugin knows about a screen](#what-the-plugin-knows-about-a-screen)
- [Before touching an element](#before-touching-an-element)
- [Which list is swiped: the main list](#which-list-is-swiped-the-main-list)
- [Where a swipe starts and how it moves](#where-a-swipe-starts-and-how-it-moves)
- [Searching a list](#searching-a-list)
- [The end of a list, and slow feeds](#the-end-of-a-list-and-slow-feeds)
- [Web content: what is in front](#web-content-what-is-in-front)
- [Rotation, keyboard, permissions and closing apps](#rotation-keyboard-permissions-and-closing-apps)
- [What has been tested](#what-has-been-tested)
- [How to check a change](#how-to-check-a-change)

## The parts

```
Cypress test  ->  plugin (Node)  ->  adb  ->  helper on the device
 (browser)         waits, retries              reads the screen, sends touches
```

| File | What it does |
|---|---|
| `src/support/index.ts` | The commands. Turns each one into a request to the plugin |
| `src/support/mirror.ts` | Shows a picture of the screen, with one invisible page element per native element. Cypress queries, assertions and time travel run on those |
| `src/protocol.ts` | The requests and answers between the two sides |
| `src/session.ts` | Runs one request at a time: waits until an element is ready, then acts |
| `src/geometry.ts` | Works out what covers what, which list is the main one, and where a swipe can start. No device needed, so it is easy to unit test |
| `src/swiper.ts` | Swipes: brings an element closer, searches a list, decides when a list has ended |
| `src/traffic.ts` | Tells whether the app is waiting for a server |
| `src/driver/types.ts` | `MobileDriver`, what a platform has to provide. Everything above is free of Android |
| `src/android/` | The Android driver, through adb |
| `android-helper/` | A small Java program that adb starts on the device. It stays running and is not installed |

The server answers a failed command with HTTP 200 and `status: 'error'` in the body, so a log full of 200s doesn't mean that everything passed.

## What the plugin knows about a screen

Everything comes from Android's accessibility information, the same that screen readers use. For each element: its text, label, id, type, position, whether it is enabled, whether it can be tapped, which ways it can still be swiped, and its drawing order among its siblings.

This is why it isn't tied to one app: nothing in `src/` looks for a particular name, text or layout. **Keep it that way.** If a fix only works because of how the demo app, Wikipedia or Joplin is built, it is the wrong fix.

The picture in Cypress is only for people. Nothing is ever found or measured on it. It has 2 pixels per dp (`IMAGE_SCALE`), so that it is sharp on a Retina display at 100% zoom. Android measures sizes in dp, and one dp is shown as one CSS pixel. A fixed size in pixels looks fine on a phone and blurry on a tablet. Reading the screen with this picture took about 10 ms longer on a tablet than with a much smaller one, and test runs took the same time.

It is also the ceiling. What an app leaves out of its accessibility information doesn't exist for the plugin, such as things drawn on a canvas or a map.

## Before touching an element

`Session.waitUntilReady` looks at the screen again and again until the element:

1. is still the same one. Lists reuse a row's view for other content, so its text is compared too
2. is visible, enabled, and has stayed put for `STILL_MS`
3. has nothing in front of its middle, neither another element nor the keyboard

If the third fails, it swipes the element towards the middle of its list (`Swiper.bringCloser`). If that doesn't help, it looks for another spot on the element that is free. If there is none, the command fails and names what is in the way. `{ force: true }` skips the third check.

## Typing: which field has the focus

Key presses go to whatever has the focus, so typing into the wrong field looks like success. `Session.act` taps the field first, unless it already has the focus, and waits until it does.

**One tap, never two.** `Session.focus` taps once, then waits for as long as the command may take. By then Android has handed the tap to the app, so a field that still has no focus is slow, or isn't a text field. It used to tap again after 0.7 seconds. That opened a slow search screen two to four times.

- The signs of a [slow feed](#the-end-of-a-list-and-slow-feeds) can't tell when a second tap would be right. They show that an app is loading, but a slow field usually loads nothing, so no sign doesn't mean that the tap was missed.
- A field that needs longer than the command's 4 seconds needs `{ timeout }`, as with any Cypress command.
- Typing into something that only opens a search screen fails, and the message says so. Tap it, then type into the field on the new screen.
- If the tap closed the keyboard and the field never took the focus, the message suggests `cy.mobile.hideKeyboard()`.

**A web page can be wrong about it.** It keeps saying that its field has the focus after the user has moved to a field outside the page, and Android's own `findFocus()` believes it. A note app with a title above a web editor is enough to run into this. So:

- If anything outside the page has the focus, the page doesn't (`toMobileTree`, and `focusedField` in the helper).
- If nothing else has it and no keyboard is showing, the field is only marked `maybeFocused`, and gets tapped to be sure.

**Where the text goes.** The tap leaves the cursor in the middle of a long text, so it is moved to the end. A field that already had the focus keeps its cursor where the test left it.

**Speed.** The device types about 30 characters a second. Text is sent in parts of 100 (`TYPE_AT_ONCE`), and `.type()` gets more time the longer the text is (`KEY_MS`).

Some fields can only be copied from while they have the focus. `.copy()` taps those first, but only after a refusal.

## Which list is swiped: the main list

Used when a test doesn't say which list it means: `cy.mobile.swipe()`, `cy.mobile.swipeUntil()`, and the automatic search. See `mainSwipeable`.

1. Take the window that has input focus. A dialog or sheet with focus hides everything behind it, because a swipe behind it could close it.
2. In there, take every visible element that Android says can be swiped along the direction asked for. A page that scrolls counts.
3. Leave out those of which less than 20% can be seen (`LEAST_IN_VIEW`). Android calls an element visible even if another one is right in front of it. Joplin keeps its closed side menu behind the page like that, and the list in there used to be taken for the main one.
4. Prefer those that can still move that way.
5. Of those, take the one of which the most can be seen. `shareInView` checks 64 points on each.
6. If another one inside it fills at least 60% of it (`FILLS`), take that one. Apps wrap lists in pagers and pull-to-refresh areas, and a finger lands on the list.

**Limits**

- Only the main list is searched. For any other list, the test has to use `.swipeUntil()` on it.
- The error names the other lists, but only those visible at that moment. One further down the page isn't mentioned.
- The largest list isn't always the one a person would mean. With two lists side by side, the wider one wins. With equal ones, the first in the app's own order does.
- A list with too few rows to fill its space can't be swiped, so it looks like no list at all. On a tall tablet that can be the whole first page of a feed. `Swiper.search` waits for it, see [slow feeds](#the-end-of-a-list-and-slow-feeds).
- With two apps side by side, only the one that has the focus is searched. That is the one opened or touched last.
- An app that draws its own scrolling and doesn't tell Android about it has no list as far as the plugin knows. The error then says that nothing on the screen can be swiped.

## Where a swipe starts and how it moves

`findLane` tries five lines across the list (`LANES`) and picks the longest stretch with nothing in front of it. The finger goes down on a spot that:

- isn't covered by another element or the keyboard
- isn't inside another list or slider that would take the swipe for itself
- isn't somewhere web content may have something in front
- is away from the edges of the screen (`EDGE`), which belong to the system: home, back, notifications. This is a fixed distance in dp. It used to be a percentage, and on short screens swipes opened the recent-apps view

The helper then moves the finger just past the distance Android ignores, slows down towards the end and rests before letting go. The list stays where it was let go, at most 5% short of the distance asked for and never past it. A fast swipe would fly on by an unknown distance and could skip rows.

## Searching a list

The `getBy` commands search by themselves once the element has been missing for `QUIET_MS` from a screen that doesn't change and shows no spinner. They go to the end of the main list and then back to the start, for at most 20 seconds (`autoSwipe.timeout`). They never search when the test may expect the element to be absent.

`swipeUntil` goes one way, for at most 60 seconds, and ends when the element can be tapped.

Each step moves by 80% of what shows (`SEARCH_STEP`), so the rest stays on the screen and no row is skipped. A list has stopped moving when two swipes in a row change nothing, or when Android says that it can't go further.

## The end of a list, and slow feeds

The hard part: a list that has ended looks exactly like one that is loading more without a spinner. Giving up too soon fails a good test. Waiting too long makes every search for something missing slow.

`Swiper.loadsMore` keeps looking at the end of a list for as long as one of these holds, and goes on the moment more rows show:

| Sign | Waits at most | Constant |
|---|---|---|
| The test or plugin option set `loadTimeout` | exactly that long | |
| A visible spinner inside the list | 10 s | `LOADING_MS` |
| The app asked a server for something and has no answer yet | 10 s from the request | `LOADING_MS` |
| The server has just answered | 2 s from the answer | `ANSWERED_MS` |
| None of these | 1 s | `LOAD_MS` |
| The device doesn't tell what the app sends | 3 s | `LOAD_UNKNOWN_MS` |

**How it knows that the app is waiting.** Android counts the bytes and packets each app has sent and received (`dumpsys netstats`). `TrafficWatch` compares two readings. More sent than empty packets need is a request. More received than empty packets need is an answer. If both happened between two readings, it assumes that the app is still waiting, since the answer may belong to an earlier request. It reads after every action and swipe, because the first request often leaves while the screen is still opening.

It sees only how much, never what or to whom.

**When there is no list yet.** The same signs decide how long to wait for one, but it gets at least 4 seconds (`LIST_MS`). The wait starts again whenever something is added to the screen. This matters on tablets: 20 rows fill a phone, but not a tablet, so the app may need several answers before anything can be swiped.

**Limits**

- Other traffic looks the same as a list loading. In an app that keeps sending analytics, a real end can take up to 10 seconds. `loadTimeout` settles it.
- If another request is answered while the list's own is still open, the wait ends 2 seconds later. A slower feed then needs `loadTimeout`.
- A list that loads from the device itself, such as from a slow database, sends nothing and gets 1 second.
- Android's own apps share one count for the whole system, so it isn't used for them. They get 3 seconds.
- The search as a whole still has its limit, so with slow pages the automatic 20 seconds can run out first. Use `swipeUntil`, or raise `autoSwipe.timeout`.

**Not used, and why.** Open connections: apps keep them open after the answer. The app's own requests: reading those needs a proxy and a certificate on the device. A fixed long wait: every search for something missing would take that long.

## Web content: what is in front

For native elements, Android gives a drawing order, so a header in front of a list is known to be in front (`coverAt`). For web content inside an app it gives none. A fixed header and the row sliding under it are then just two elements in the same place.

When two such elements overlap (`mayBeCovered`), the plugin doesn't guess:

1. It swipes the element to the middle of the page once. Fixed bars sit at the edges, so there they are out of the way.
2. If something still overlaps, it looks for a spot on the element where nothing does.
3. If there is none, it taps the middle anyway. This is the normal case for a button in the fixed header itself, which always has rows under it.

Swipes start where nothing overlaps, so they don't begin on a bar that would not pass them on.

**Limits**

- In step 3, a row that can't be moved clear can lead to a tap on the bar in front of it, and the plugin can't tell. Check the result of the tap in the test.
- Tapping a button in a fixed bar can move the page first.
- Web content reports a new position up to 0.3 seconds late. `STILL_MS` and `REVEALED_MS` exist for that. Don't shorten them for speed.
- CSS selectors don't work in there, only text, labels, roles and ids.

## Rotation, keyboard, permissions and closing apps

- **Rotating:** Android counts quarter turns from how the device is built. That is upright for phones and sideways for many tablets, so a turn number alone doesn't say which way is up. The helper compares width and height first. The next test starts the way the device was before the first one, which isn't always portrait.
- **Hiding the keyboard** presses Back, and only right after checking that a keyboard is showing. Without one, Back leaves the screen. `{ key: 'enter' }` taps the Done key itself, because the Enter key of a real keyboard submits but leaves the keyboard open. The Done key is found by the name that Google's keyboard gives it.
- **Permission alerts** are answered before the app starts, by granting or refusing through adb. A relaunch in the same test keeps what the user answered, unless that launch says what to do.
- **Closing an app while its screen is being read** makes Android wait 5 seconds for an answer. `AndroidDriver.withoutReading` prevents it. Anything new that closes an app has to go through it.
- **`launchApp()` stops the app at once**, like Force stop in Android's settings. What the app hasn't written to the device yet is lost, even if its screen already says saved. Joplin needed a moment after saving a setting.
- **With the keyboard open, the first tap on a list may only close the keyboard.** React Native lists do that unless the app turns it off, and a person has to tap twice too. Call `cy.mobile.hideKeyboard()` first.
  - The plugin doesn't close the keyboard before a tap or tap twice by itself. Android doesn't tell which lists do this. Closing it can move a button or set off a field's validation, and having to tap twice can be a real flaw in the app.
  - Instead, after its one tap, it only looks at the screen again, and adds a note to the tap in the Cypress log (`Session.explainTouch`): the keyboard closed, everything on the screen is still there, and anything new is where the keyboard was. It looks again after 0.3 seconds (`REACT_MS`), so an app that is a little slow isn't blamed. An app that closes the keyboard itself and shows nothing for longer still gets the note, so it says "may". If the app changes anything else as the keyboard closes, there is no note.
  - Nothing depends on these times. On a slow device the note can be missing or mistaken, but the test does the same either way. **Never turn it into a second tap:** a slow app may still be handling the first.
- **`uninstallApp()`, `terminateApp()` and `launchApp()`** use the `appId` option when they get no app id, never whichever app is on the screen.

## What has been tested

| | |
|---|---|
| Phone, Android API 37 emulator | All suites, also with a screen cut down to 1080 x 1500 |
| Tablet, Android API 37 emulator, 2560 x 1600 | All suites, once with a tablet that is built sideways and once with one that is built upright |
| Two apps side by side on a tablet | By hand: a search and a tap in the app that has the focus. No test for it yet |
| Real apps | Wikipedia, on the phone and both tablets. Joplin, on two phones and the sideways tablet. Android's Settings and Files for the choice of list only |
| React Native | Joplin 3.7.15 (React Native 0.86) only: notes, a web editor, settings, dialogs and a side menu. No long React Native feed yet. Bluesky was opened too, but shows nothing without an account |
| Not tested | Other Android versions, physical devices, foldables, apps in floating windows, iOS |

## How to check a change

`npm run test:unit` needs no device. `npm run cy:run` runs the demo app. `npm run cy:must-fail` has to fail in every test, with a readable message. `npm run cy:wikipedia` and `npm run cy:joplin` run real apps.

- Prove a new test by watching it fail on the old code.
- Run changes to swiping, lists or rotation on a tablet too. Create one in Android Studio > Device Manager, and choose it with `ANDROID_SERIAL=emulator-5556 npm run cy:run`. Without one, a second phone emulator can pass for an upright tablet: `adb -s emulator-5556 shell "wm size 1600x2560; wm density 320"`, and `wm size reset; wm density reset` afterwards.
- Tests must not count on how much fits on the screen. A carousel that has to be swiped on a phone can fit on a tablet.
- `demo-app/` has the awkward screens, opened by link: `page`, `feed`, `web`, `web?inner`, `panes` and `floating`. Add one when you find a layout that breaks.
- Every example in [examples.md](examples.md) is a test in `cypress/e2e/examples.cy.js`, and a unit test compares the two.
- Rebuild after changing Java: `npm run build:helper` or `npm run build:demo`.
- Stop extra emulators when you're done. With several running, a plain `npm run cy:open` doesn't know which to use.

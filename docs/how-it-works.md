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
- [Flutter apps](#flutter-apps)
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
| `src/language.ts` | Checks language codes. Needs no device |
| `src/totp.ts` | Two-factor codes. Needs no device |
| `src/traffic.ts` | Tells whether the app is waiting for a server |
| `src/driver/types.ts` | `MobileDriver`, what a platform has to provide. Everything above is free of Android |
| `src/android/` | The Android driver, through adb |
| `android-helper/` | A small Java program that adb starts on the device. It stays running and is not installed |

The server answers a failed command with HTTP 200 and `status: 'error'` in the body, so a log full of 200s doesn't mean that everything passed.

## What the plugin knows about a screen

Everything comes from Android's accessibility information, the same that screen readers use. For each element: its text, label, id, type, position, whether it is enabled, whether it can be tapped, which ways it can still be swiped, and its drawing order among its siblings.

This is why it isn't tied to one app: nothing in `src/` looks for a particular name, text or layout. **Keep it that way.** If a fix only works because of how the demo app or one of the real apps is built, it is the wrong fix.

The picture in Cypress is only for people. Nothing is ever found or measured on it. It has 2 pixels per dp (`IMAGE_SCALE`), so that it is sharp on a Retina display at 100% zoom. Android measures sizes in dp, and one dp is shown as one CSS pixel. A fixed size in pixels looks fine on a phone and blurry on a tablet. Reading the screen with this picture took about 10 ms longer on a tablet than with a much smaller one, and test runs took the same time.

An app can forbid pictures of its window (`FLAG_SECURE`). Android then hands out a black one, and `cy.mobile.screenshot()` gets the same. The elements can still be read, so tests work as usual. `dumpsys window windows` shows `SECURE` in that window's flags. Ente Auth does this on purpose, LocalSend doesn't.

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

**A field can vanish behind the keyboard that its own tap opened.** Apps move the field up by themselves. Ente Auth, a Flutter app, doesn't when the field sits low on the page, and while it is hidden, Flutter leaves it out of what it tells. It still has the focus and takes keys.

- On the lower half of the screen, `Session.focus` waits for the keyboard (`KEYBOARD_MS` at most) and 0.3 seconds more (`REACT_MS`), so that typing doesn't start while things move.
- `Session.hiddenIn` decides that the field is hidden, and not gone: the keyboard covers the spot that was tapped, the page that held the field is still there, and no other field has the focus. Anything else fails as before.
- It then uses keys only, because nothing else reaches a field that Android doesn't list. Ctrl+End puts the cursor last, and clearing is one Backspace for each character. Ctrl+A is no use here: Ente's fields ignored it.
- Afterwards it swipes the page so that the field shows again and the test can check it. In Flutter that usually closes the keyboard.
- **Known gap:** if the page moves at the very moment of the tap, the keyboard doesn't cover the spot that was tapped, and the command fails with "it did not take focus when tapped". Seen in Ente Auth's form with two such fields in a row, about once in 40 tries.

**An element that was gone for a moment comes back as a new page element.** So commands hand on whatever stands for it now (`currentElement` in `mirror.ts`). Otherwise `.clear().type()` fails with Cypress's message about a detached element.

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

**Empty packets must never count as less than nothing.** The plugin takes 72 bytes off for each packet, the most an empty one needs, but many are smaller. That difference used to add up: after some connections that carried nothing, the next real request was hidden behind it, and the plugin gave up on a feed that was still loading. The tests for offline mode brought this out, but any app that opens connections without using them could have. Now what was carried so far can't go below zero. It still adds up from one reading to the next, because a request can be sent in parts.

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

## Flutter apps

Flutter draws its own screen, and Android sees one empty view. But as soon as something reads the screen the way a screen reader does, Flutter builds a full description of it. Nothing has to be added to the app.

That description differs from a native app's, so `readAsFlutter` in `nodes.ts` translates it. An app counts as Flutter if its APK holds `libflutter.so` (`AndroidDriver.isFlutter`). These are habits of Flutter, not of one app.

| What Flutter does | What the plugin does |
|---|---|
| Visible text arrives as a label | Uses it as the text too |
| The name and test id of a text field, or the name of an icon button, sit on an element around it | Moves them to the field or button, if it is the only one in there. A form, card or list keeps its own name |
| That element can call itself a text field too | Keeps the inner one, which has the text |
| After a swipe closed the keyboard, a field can still say that it has the focus, but ignores typing | Without a keyboard, it is only `maybeFocused`, so it is tapped |
| Nothing says what is in front | Treats it like [web content](#web-content-what-is-in-front). The children come in reading order, which is not the order they are drawn in |
| A dialog has an invisible layer over the whole screen that closes it | Ignored as a cover (`overlaps`), or every button in a dialog would seem covered. This holds for every app |

**Limits**

- A widget's `Key` never leaves the app. Only `Semantics(identifier:)` arrives as a test id.
- A switch or button without a name of its own stays nameless. Its text may be part of the card around it.
- Anything painted without `Semantics` doesn't exist for the plugin, such as a game or a chart.
- Parts of an app that are Flutter inside a native app, and native views inside a Flutter app, haven't been tried.

Pictures that can be tapped count as buttons in every app, not only in Flutter.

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

## Location, files, camera, offline, language, fingerprint, notifications and two-factor codes

- **What a test changes on the device is undone when the next test starts** (`Session.startTest`), and when Cypress ends, even by a crash (`AndroidDriver.runOnExit`: the helper on the device does it). Anything new that changes the device has to do both. The camera is the one exception, see below.
- **`setLocation()`** stands in for the device's `gps` and `network` sources, through Android's own mock locations. The combined source that most apps use follows those two. The helper repeats the location every second, because an app that starts listening later never hears of one that was reported once. Android marks it as simulated, and apps can check that. The emulator's own `geo fix` isn't marked, but works on emulators only, and there is no way to read the old location to put it back. What a server works out from the device's IP address isn't touched. That needs a VPN or proxy.
- **`addFile()`** copies the file, then asks Android to list it. It writes down what it added in a list on the device, and removes only that. The date is set to now, so the file comes first in pickers.
  - On a device without any photos, Android's file picker remembers that there are none. If it runs in the background while the first photo arrives, it goes on leaving photos out. So the plugin ends it first, only if it is in the background.
  - The photo picker shows no file names, only "Photo taken on" and a date. The file picker shows names.
- **`setCamera()`** uses the virtual room that an emulator's back camera films (`src/android/virtual-room.ts`). The emulator's console can put a picture on the wall or on the table (`virtualscene-image`). The one on the table is used, because a chair hides a corner of the other.
  - The console can't move the camera, but it plays recordings of movements. So the plugin writes one in the same format that holds only a position, right above the table, and plays it. This needs no access token, unlike the emulator's gRPC interface.
  - The camera turns with the screen, also on `rotate()`, so that the picture is upright. If an app forces another orientation itself, it isn't. Looking straight down, this never changes which way gravity pulls, so the screen doesn't turn along.
  - It stays 2.4 meters above the table, so that the picture takes up about 40% of the width. Many scanners only read a window in the middle: from closer by, Ente Auth scanned a QR code on a phone, but not on a tablet. It also keeps all of the picture in view for 16:9, where the emulator cuts a quarter off one side only.
  - The browser opens the picture and paints it on a white square first (`src/support/picture.ts`). The emulator shows transparent parts as black, which hides many QR codes. It also answers "OK" to a file it can't read, and then shows black.
  - The emulator reads the file again each time an app opens the camera, so it is kept until the picture goes.
  - That reading sometimes goes wrong, so the picture is sent again once the camera is open. See [the black square](#the-black-square-why-the-camera-picture-is-sent-again).
  - Afterwards, the room is empty again and the device is held the way it was. Where its camera stood in the room can't be read, so it goes back to where emulators start. The device can't run the emulator's console, so after a crash the next run does this instead.
- **`setOffline()`** turns on airplane mode, so apps are told what they are told in real life. Android can also block a single app in its firewall, but that only came with recent versions, and it wasn't tried here.
  - Android answers before anything has happened. So the plugin waits until no network is in use (0.3 to 0.9 seconds). Coming back, it waits for the same kind of network as before. Mobile data returns first and Wi-Fi about 2 seconds later, and apps see that as another change.
  - Android keeps Wi-Fi on in airplane mode for people who once turned it on there. Then the plugin turns Wi-Fi off as well, and on again afterwards.
  - `adb` reaches an emulator and a device on a cable without the network. Over Wi-Fi it doesn't, so the command refuses.
  - The commands that undo it are also kept in a file on the device. If even the helper is killed, the next run uses them. Otherwise, all later tests would quietly run offline.
- **`language`** uses the setting that Android 13 and newer have for each app (`cmd locale set-app-locales`). It is set after the app's data is wiped, because wiping it resets the language too. Android takes any nonsense without an error, so `src/language.ts` checks the code first. Apps that were never given a language by a test are left alone, so a language that someone chose by hand stays.
- **`addFingerprint()`** uses the interface that Android has to test its own fingerprint code (`FingerprintManager.createTestSession`, in `Fingerprint.java`). `adb` is allowed to, and it needs no PIN and no screens in Settings. Android then believes that a finger was added and recognized.
  - **Cleaning up a simulated finger deletes real ones too.** So the plugin never simulates one where a real one exists. On an emulator it uses the real one instead, through the emulator's own sensor (`finger touch 1`; a wrong one is 9). On a physical device it refuses.
  - A key that only the sensor can unlock stays locked with a simulated finger, because secure hardware has to confirm a real reading. The emulator's own sensor does confirm it.
  - The id of the simulated finger is kept in a file on the device. If the helper is killed, the next run removes that finger, but only if it is still the only one. So a finger that someone adds in between is safe.
  - Afterwards, Android thinks that a real finger got lost and shows a notification, "Set up Fingerprint Unlock again". It slid over the app in the next test and caught its taps. The helper dismisses that one notification, which takes about 0.3 seconds.
- **`touchFingerprint()`** waits until Android says that an app is asking (`dumpsys fingerprint`). A touch before that would be lost.
- **A locked app counts as opened** when Android says it is the active one and one of Android's own windows is in front of it. While a fingerprint prompt shows, Android reports only the prompt, so `launchApp()` used to wait 20 seconds and then fail.
- **Android's own windows** are read if they have the focus (the fingerprint prompt, the open list of notifications), and so is a notification that slides over the app. The bars at the edges aren't, because their clock and battery would be on every screen. That notification is recognized by an id that is part of Android (`android:id/status_bar_latest_event_content`), so custom layouts may be missed.
- **A notification that slides in is disabled for its first 0.8 seconds.** Android ignores touches on it for about 0.7 seconds, so that nobody taps one by accident. Measured on all three emulators: taps up to 0.6 seconds after it appeared did nothing, and from 0.8 seconds on they all worked. Actions wait for an element to be enabled anyway, so there is still only one tap.
- **Android's "notification cooldown" is off on emulators during a run**, and restored afterwards like the animations. With it on, no notification slides in for about 2 minutes after airplane mode, so a test with `setOffline()` changed the tests after it. Seen with and without the setting on two emulators.
- **Sending a push message to an app isn't possible from outside.** It takes a permission that only Google's own service has, not even `adb`. On emulator images without the Play Store, `adb root` might allow it. That wasn't tried, and it wouldn't work on physical devices.
- **A space that keeps words on one line counts as a space** in `getByText()` and the others. French has one before "!" and it looks like any other, so a test written from what is on the screen failed. `cy.contains()` does the same. Assertions such as `have.text` still compare the exact characters.
- **A plain text can say that it is editable.** Android's `TextView` does once an app has added something to its text. The helper only believes it if the text can also get the focus. Otherwise it became a text field in Cypress, and `have.text` found nothing.
- **`totp()`** runs in Node and follows RFC 6238. The secret never appears in the Cypress log or in an error.
- **Touches say that they are a finger** (`Device.java`). Without that, Android's file picker ignored every tap on a file, without an error.
- **After an update that asks for more permissions**, Android can leave the new ones out of an app's list of answers until something answers them. `permissions.ts` therefore also reads what the app asks for.

### The black square: why the camera picture is sent again

**What we saw.** On the tablet emulator, Ente Auth's scanner was sometimes stuck: 3 of 6 runs of its suite. The room and the table were sharp, but a solid black square lay where the QR code should be, for as long as the camera stayed open. In the demo app, the table was sometimes empty instead. The picture file was fine, and the emulator had answered "OK".

**What causes it.** The emulator loads the picture at the moment an app opens the camera, and now and then that fails. Why isn't known, as it happens inside the emulator. It was only seen on the tablet, which draws with the computer's graphics chip. A phone emulator that does so too never showed it. Sending a picture while the camera is already open never failed, in 164 tries on the two.

**What the plugin does** (`resendWhenOpened` in `src/android/android-driver.ts`):

1. `setCamera()` sends the picture right away. That is enough if the camera is open already, and most of the time if it isn't.
2. While a picture is set, the plugin follows Android's camera log (`logcat -s CameraService`), which has a line for each time an app opens a camera.
3. It sends the same picture again 0.3 and 1.2 seconds after that line. The second time is for a computer that is slow to open the camera. If the picture was fine, nothing changes.
4. It stops when the test sets another picture or the next test starts.

It always does this, because the plugin can't tell whether the picture is there: the emulator doesn't say, and apps such as Ente Auth block screenshots. It only repeats what the test asked for and never touches the app.

**How it was checked.** Both faults were forced, 24 times with and 24 times without this. Without it, the picture came back once. With it, it came back every time, within half a second. Ente Auth's suite then passed 6 of 6 times on the tablet. So an app can see a black square or an empty table for up to half a second. A test that takes a photo right after the camera opens should wait for a second first.

## What has been tested

| | |
|---|---|
| Phone, Android API 37 emulator | All suites, also with a screen cut down to 1080 x 1500 |
| Tablet, Android API 37 emulator, 2560 x 1600 | All suites, once with a tablet that is built sideways and once with one that is built upright |
| Two apps side by side on a tablet | By hand: a search and a tap in the app that has the focus. No test for it yet |
| Real apps | Wikipedia, on the phone and both tablets. Joplin, on two phones and the sideways tablet. Android's Settings and Files for the choice of list only |
| React Native | Joplin 3.7.15 (React Native 0.86) only: notes, a web editor, settings, dialogs and a side menu. No long React Native feed yet. Bluesky was opened too, but shows nothing without an account |
| Flutter | Ente Auth 4.4.27 and LocalSend 1.19.1 only: forms, menus, dialogs, tabs, settings, a very long page and turning the device. No maps, games, or web pages inside a Flutter app |
| Location, files | The demo app on phones and a tablet, with Android's photo and file pickers. No real app yet |
| Camera | The demo app in 4:3 and 16:9, upright and on its side, on a phone and a tablet. Ente Auth scans QR codes from it on both, also one of 388 characters. Not tried: taking a photo in an app, web pages that use the camera, and other emulator versions than 37.3 |
| Offline | The demo app on a phone and a tablet, including a web page inside it, and Wikipedia's search on a phone. Runs killed halfway left both devices online again. Going offline also works where Wi-Fi stays on in airplane mode, in about 3 seconds. Not tried: physical devices |
| Language | French and Arabic in Wikipedia, Joplin, Ente Auth and LocalSend, so native, React Native and Flutter. Brazilian Portuguese too in the demo app |
| Fingerprint | The demo app on two phones and a tablet: right and wrong finger, "Use password", and an app that is locked from the start. Ente Auth on a phone and the tablet, and by hand on the tablet with its lock on. A real finger on one emulator, also for a key that only the sensor can unlock. Runs killed halfway left no finger behind. Joplin has a fingerprint setting, but never asked, not even with a real finger and a PIN. Not tried: physical devices, which should work from Android 12 on |
| Notifications | The demo app's own, on two phones and a tablet: from the list, from a button on one, and as it slides in. No real push message yet |
| Two-factor codes | The values in RFC 6238, and the codes that Ente Auth shows: SHA1, SHA256 and SHA512, 6 and 8 digits, 30 and 60 seconds. No login to a real service yet |
| Not tested | Other Android versions, physical devices, foldables, apps in floating windows, iOS |

## How to check a change

`npm run test:unit` needs no device. `npm run cy:run` runs the demo app. `npm run cy:must-fail` has to fail in every test, with a readable message. `npm run cy:wikipedia`, `cy:joplin`, `cy:ente` and `cy:localsend` run real apps.

- Prove a new test by watching it fail on the old code.
- Run changes to swiping, lists or rotation on a tablet too. Create one in Android Studio > Device Manager, and choose it with `ANDROID_SERIAL=emulator-5556 npm run cy:run`. Without one, a second phone emulator can pass for an upright tablet: `adb -s emulator-5556 shell "wm size 1600x2560; wm density 320"`, and `wm size reset; wm density reset` afterwards.
- Tests must not count on how much fits on the screen. A carousel that has to be swiped on a phone can fit on a tablet.
- `demo-app/` has the awkward screens, opened by link: `page`, `feed`, `web`, `web?inner`, `panes`, `floating`, `location`, `files`, `camera`, `network`, `language`, `fingerprint` and `notifications`. Add one when you find a layout that breaks.
- Every example in [examples.md](examples.md) is a test in `cypress/e2e/examples.cy.js`, and a unit test compares the two.
- Rebuild after changing Java: `npm run build:helper` or `npm run build:demo`.
- Stop extra emulators when you're done. With several running, a plain `npm run cy:open` doesn't know which to use.

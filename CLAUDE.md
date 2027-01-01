# cypress-native

Lets Cypress tests drive native mobile apps, without Appium. Proof of concept, Android only so far.

- **Read [docs/how-it-works.md](docs/how-it-works.md) before changing how elements are found, touched or swiped.** It says how each decision is made, why, and what the known limits are. Update it in the same commit.
- **Stay general.** Nothing in `src/` may depend on how the demo app, Wikipedia, Joplin, Ente, LocalSend or any other single app is built.
- **`src/driver/types.ts` is the border between platforms.** Android belongs in `src/android/` and `android-helper/`. iOS will be a second driver.
- **Commands and options** are documented in `README.md`, with examples in `docs/examples.md` that also run as tests.
- Test with `npm run test:unit`, `npm run cy:run`, `npm run cy:must-fail` (every test there has to fail), and the real apps: `npm run cy:wikipedia`, `cy:joplin`, `cy:ente` and `cy:localsend`.
- Don't use or copy code from Appium, mobilecli or Mobilewright. They are inspiration only.

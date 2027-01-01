// The examples in docs/examples.md. A unit test checks that the two stay the same.
beforeEach(() => {
  cy.mobile.launchApp()
})

it('signs in', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByPlaceholder('Password').type('cypress123')
  cy.mobile.hideKeyboard()
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).check()
  cy.mobile.getByRole('button', { name: 'Sign in' }).should('be.enabled').tap()
  cy.mobile.getByText('Welcome, ada@example.com', { exact: true }).should('be.visible')
})

it('finds elements in different ways', () => {
  cy.mobile.getByTestId('title').should('have.text', 'Sign in')
  cy.mobile.getByText('Sign in').should('have.length', 2)              // the title and the button
  cy.mobile.getByText('Sign in').first().should('be.visible')          // pick one of several
  cy.mobile.getByRole('button', { name: /^sign in$/i }).should('be.disabled')
  cy.mobile.getByTestId('error').should('not.exist')
})

it('ticks and clears a checkbox', () => {
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).check().should('be.checked')
  cy.mobile.getByRole('checkbox', { name: 'Remember me' }).uncheck().should('not.be.checked')
})

it('taps an icon by its label, then goes back', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByLabel('New message').tap()                            // an icon has no text, only a label
  cy.mobile.getByTestId('status').should('have.text', 'Tapped New message')
  cy.mobile.back()
  cy.mobile.getByTestId('title').should('have.text', 'Sign in')
})

it('reaches elements anywhere on a page without swiping', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByText('Place order').tap()                             // far below, and under a fixed footer
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Place order')
  cy.mobile.getByText('Product 1', { exact: true }).tap()              // back at the top
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Product 1')
})

it('picks a filter from a carousel', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByTestId('filters').swipeUntil('left', { text: 'Filter 13' }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Filter 13')
})

it('reads a list inside a page', () => {
  cy.mobile.openUrl('cypress-native-demo://page')
  cy.mobile.getByTestId('reviews').swipeUntil('up', { text: 'Review 27' }).should('be.visible')
  cy.mobile.getByTestId('reviews').swipe('down')                       // one swipe back, inside the list
  cy.mobile.getByText('Review 27').should('not.exist')
})

it('scrolls a feed that never ends', () => {
  cy.mobile.openUrl('cypress-native-demo://feed')
  cy.mobile.swipeUntil('up', { text: 'Post 75' }, { timeout: 90000 }).tap()
  cy.mobile.getByTestId('status').should('have.text', 'Tapped Post 75')
  cy.mobile.swipe('down', { distance: 0.3 })                           // move by about a third of what shows
})

it('scrolls a feed that is slow to load more', () => {
  cy.task('slowServer', 4000).then((server) => {
    cy.mobile.openUrl(`cypress-native-demo://feed?server=${encodeURIComponent(server)}`)
  })
  cy.mobile.swipeUntil('up', { text: 'Post 50' }, { loadTimeout: 8000 }).should('be.visible')
})

it('waits for something slow to appear', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByText('Welcome', { timeout: 20000 }).should('be.visible')
})

it('double-taps to like, and taps to open', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByTestId('photo').doubleTap()
  cy.mobile.getByTestId('status').should('have.text', 'Liked photo')
  cy.mobile.getByTestId('photo').tap()
  cy.mobile.getByTestId('status').should('have.text', 'Opened photo')
})

it('opens a menu with a long press', () => {
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByText('Order 2', { exact: true }).longPress({ durationMs: 1000 })
  cy.mobile.getByText('Options for Order 2').should('be.visible')
})

it('edits, copies and pastes text', () => {
  cy.mobile.getByTestId('email').type('ada@example.com').copy()
  cy.mobile.getByTestId('email').type('{selectAll}{del}').should('have.value', '')
  cy.mobile.getByTestId('email').type('Hi ').paste().should('have.value', 'Hi ada@example.com')
  cy.mobile.getByTestId('email').clear().type('grace@example.con{backspace}m').should('have.value', 'grace@example.com')
})

it('closes the keyboard with its own Done key', () => {
  cy.mobile.openUrl('cypress-native-demo://floating')
  cy.mobile.getByTestId('search').type('invoices')
  cy.mobile.hideKeyboard({ key: 'enter' })
  cy.mobile.getByTestId('search').should('have.value', 'invoices')
})

it('answers a permission alert', () => {
  cy.mobile.launchApp({ permissions: 'ask' })
  cy.mobile.getByTestId('email').type('ada@example.com')
  cy.mobile.getByTestId('password').type('cypress123')
  cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
  cy.mobile.getByRole('button', { name: 'Turn on notifications' }).tap()
  cy.mobile.getByRole('button', { name: 'Allow', exact: true }).tap()
  cy.mobile.getByText('Notifications are on').should('be.visible')
})

it('tells the app that the device is somewhere else', () => {
  cy.mobile.setLocation({ latitude: 48.8584, longitude: 2.2945 })
  cy.mobile.openUrl('cypress-native-demo://location')
  cy.mobile.getByTestId('gps').should('have.text', 'gps: 48.8584, 2.2945')
})

it('chooses a photo from the library', () => {
  cy.mobile.addFile('cypress/fixtures/receipt.png')
  cy.mobile.openUrl('cypress-native-demo://files')
  cy.mobile.getByText('Choose photo').tap()
  cy.mobile.getByLabel('Photo taken on').first().tap()                 // the newest one comes first
  cy.mobile.getByText('Done').tap()
  cy.mobile.getByTestId('status').should('contain.text', '6790 bytes, image/png')
})

it('chooses a document by its name', () => {
  cy.mobile.addFile("cypress/fixtures/order's list.csv")
  cy.mobile.openUrl('cypress-native-demo://files')
  cy.mobile.getByText('Choose document').tap()
  cy.mobile.getByText("order's list.csv").tap()
  cy.mobile.getByTestId('status').should('contain.text', "Chose order's list.csv")
})

it('shows a picture to the camera', () => {
  cy.mobile.setCamera('cypress/fixtures/colors.png')
  cy.mobile.openUrl('cypress-native-demo://camera')
  cy.mobile.getByTestId('status').should('have.text', 'Sees red, green, blue, white')
})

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

it('signs in with a fingerprint', () => {
  cy.mobile.addFingerprint()                                           // before the app looks for one
  cy.mobile.openUrl('cypress-native-demo://fingerprint')
  cy.mobile.getByText('Unlock', { exact: true }).tap()
  cy.mobile.touchFingerprint({ match: false })                         // a finger that the device does not know
  cy.mobile.getByText('Not recognized').should('be.visible')
  cy.mobile.touchFingerprint()                                         // waits until the app asks
  cy.mobile.getByTestId('status').should('have.text', 'Unlocked')
})

it('opens the app from a notification', () => {
  cy.mobile.openUrl('cypress-native-demo://notifications')
  cy.mobile.getByText('News', { exact: true }).tap()                   // the demo app sends itself one
  cy.mobile.openNotifications()
  cy.mobile.getByText('Ten new articles').tap()
  cy.mobile.getByTestId('status').should('have.text', 'Opened quiet')
})

it('starts the app in another language', () => {
  cy.mobile.launchApp({ language: 'fr' })
  cy.mobile.openUrl('cypress-native-demo://language')
  cy.mobile.getByTestId('status').should('have.text', 'Bonjour')
})

it('types the code that an authenticator app would show', () => {
  cy.mobile.totp('JBSW Y3DP EHPK 3PXP').then((code) => {               // the setup key of a test account
    cy.mobile.getByTestId('email').type(code).should('have.value', code)
  })
})

it('closes the app and opens it again', () => {
  cy.mobile.terminateApp()                                             // your app, from the appId option
  cy.mobile.launchApp()                                                // same test, so its data is still there
  cy.mobile.getByTestId('title').should('be.visible')
  cy.mobile.home()
  cy.mobile.getByTestId('title').should('not.exist')
})

it('removes the app and installs it again', () => {
  cy.mobile.uninstallApp('dev.cypressnative.demo')                     // or uninstallApp() for the appId option
  cy.mobile.installApp('demo-app/demo.apk')
  cy.mobile.launchApp('dev.cypressnative.demo')
  cy.mobile.getByTestId('title').should('be.visible')
})

it('turns the device and takes a picture', () => {
  cy.mobile.rotate('landscape')
  cy.mobile.getByTestId('title').should('be.visible')
  cy.mobile.screenshot('sign-in-landscape')                            // cypress/screenshots/sign-in-landscape.png
  cy.mobile.rotate('portrait')
})

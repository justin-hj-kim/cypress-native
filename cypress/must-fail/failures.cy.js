// Every test here has to FAIL. They prove that checks are real and errors are readable.
// Run with: npm run cy:must-fail
describe('must fail', { defaultCommandTimeout: 1200 }, () => {
  beforeEach(() => { cy.mobile.launchApp({ clearState: true }) })

  it('element that is not there', () => { cy.mobile.getByTestId('no-such-id') })
  it('wrong text', () => { cy.mobile.getByTestId('title').should('have.text', 'Sign up') })
  it('asserting absence of something present', () => { cy.mobile.getByTestId('email').should('not.exist') })
  it('tapping a disabled button', () => { cy.mobile.getByRole('button', { name: 'Sign in' }).tap() })
  it('tapping an ambiguous match', () => { cy.mobile.getByText('Sign in').tap() })
  it('typing into something that is not a field', () => { cy.mobile.getByTestId('title').type('hello') })
  it('unsupported command on a device element', () => { cy.mobile.getByTestId('title').rightclick() })
  it('a row that is not in the list', () => {
    cy.mobile.openUrl('cypress-native-demo://page')
    cy.mobile.getByText('Product 99').tap()
  })
  it('a post that an endless feed never shows', () => {
    cy.mobile.openUrl('cypress-native-demo://feed')
    cy.mobile.swipeUntil('up', { text: 'Post 0' }, { timeout: 5000 })
  })
  it('a feed that is slower than loadTimeout allows', () => {
    cy.task('slowServer', 4000).then((server) => {
      cy.mobile.openUrl(`cypress-native-demo://feed?server=${encodeURIComponent(server)}`)
    })
    cy.mobile.swipeUntil('up', { text: 'Post 50' }, { loadTimeout: 1500 })
  })
  it('an element left under the footer because swiping is off', () => {
    cy.mobile.openUrl('cypress-native-demo://page')
    cy.mobile.getByText('Product 20', { autoSwipe: false }).tap({ autoSwipe: false })
  })
  it('hiding the keyboard with a key that does not hide it', () => {
    cy.mobile.getByTestId('email').tap()
    cy.mobile.hideKeyboard({ key: 'enter' })
  })
  it('a location that does not exist', () => { cy.mobile.setLocation({ latitude: 148.8, longitude: 2.3 }) })
  it('a file that is not there', () => { cy.mobile.addFile('cypress/fixtures/missing.png') })
  it('a camera picture that is not there', () => { cy.mobile.setCamera('cypress/fixtures/missing.png') })
  it('a camera picture that is no picture', () => { cy.mobile.setCamera('cypress.config.js') })
  it('a language that does not exist', () => { cy.mobile.launchApp({ language: 'xx-YY' }) })
  it('a page that needs the internet, offline', () => {
    cy.mobile.launchApp()
    cy.mobile.setOffline()
    cy.mobile.openUrl('cypress-native-demo://network?port=1')
    cy.mobile.getByText('web: online')
  })
  it('a finger before the device has a fingerprint', () => { cy.mobile.touchFingerprint() })
  it('a finger that no app asked for', () => {
    cy.mobile.addFingerprint()
    cy.mobile.launchApp()
    cy.mobile.touchFingerprint()
  })
  it('unlocking with the wrong finger', () => {
    cy.mobile.addFingerprint()
    cy.mobile.launchApp()
    cy.mobile.openUrl('cypress-native-demo://fingerprint')
    cy.mobile.getByText('Unlock', { exact: true }).tap()
    cy.mobile.touchFingerprint({ match: false })
    cy.mobile.getByText('Unlocked')
  })
  it('a secret with a typing error', () => { cy.mobile.totp('JBSWY3DPEHPK3PX1') })
  it('app that is not installed', () => { cy.mobile.launchApp('com.example.missing') })
})

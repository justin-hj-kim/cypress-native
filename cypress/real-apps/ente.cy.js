// Made-up secrets, for accounts that do not exist.
const SECRET = 'JBSWY3DPEHPK3PXP'
const LONG_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA'

/** The app shows a code in groups, such as "123 456". */
const expectCode = (issuer, secret, options) => {
  cy.mobile.totp(secret, options).then((code) => {
    cy.mobile.getByText(`${issuer}, ada@example.com`)
      .should((item) => expect(item.text().replace(/\s/g, '')).to.contain(code))
  })
}

const link = (issuer, secret, options = {}) => {
  const query = new URLSearchParams({ secret, issuer, ...options })
  cy.wait(1500) // The app ignores a link that comes within a second of the last one.
  cy.mobile.openUrl(`otpauth://totp/${issuer}:ada@example.com?${query}`)
}

describe('Ente Auth, a Flutter app', () => {
  beforeEach(() => {
    cy.mobile.launchApp()
    cy.mobile.getByText('Use without backups').tap()
    cy.mobile.getByRole('button', { name: 'OK' }).tap()
    cy.mobile.getByText('Enter a setup key').should('be.visible')
  })

  it('shows the same code as cy.mobile.totp() for an account typed in by hand', () => {
    cy.mobile.getByTestId('auth_empty_manual_setup').tap()
    cy.mobile.getByTestId('auth_manual_issuer').type('Shop').should('have.value', 'Shop')
    cy.mobile.getByLabel('Secret').type(SECRET)
    cy.mobile.getByLabel('Account').type('ada@example.com').should('have.value', 'ada@example.com')
    cy.mobile.getByTestId('auth_manual_save').tap()
    expectCode('Shop', SECRET)
  })

  it('shows the same code for other lengths, periods and algorithms', () => {
    cy.mobile.getByTestId('auth_empty_manual_setup').tap()
    cy.mobile.getByLabel('Issuer').type('Bank')
    cy.mobile.getByLabel('Secret').type(LONG_SECRET)
    cy.mobile.getByLabel('Account').type('ada@example.com')
    cy.mobile.getByTestId('auth_manual_advanced').tap()
    cy.mobile.getByTestId('auth_manual_algorithm').tap()
    cy.mobile.getByText('SHA256').tap()
    cy.mobile.getByPlaceholder('Period').clear().type('60').should('have.value', '60')
    cy.mobile.getByPlaceholder('Digits').clear().type('8').should('have.value', '8')
    cy.mobile.getByTestId('auth_manual_save').tap()
    expectCode('Bank', LONG_SECRET, { algorithm: 'SHA256', digits: 8, period: 60 })
  })

  it('shows the same code for accounts added with a link, as a QR code holds it', () => {
    link('Sha512', LONG_SECRET, { algorithm: 'SHA512' })
    expectCode('Sha512', LONG_SECRET, { algorithm: 'SHA512' })
    link('Sha1', LONG_SECRET, { digits: 8 })
    expectCode('Sha1', LONG_SECRET, { digits: 8 })
    link('Sha256', SECRET, { algorithm: 'SHA256', period: 60 })
    expectCode('Sha256', SECRET, { algorithm: 'SHA256', period: 60 })
  })
  it('scans the QR code of an account', () => {
    cy.mobile.setCamera('cypress/fixtures/qr.png')
    cy.mobile.getByRole('button', { name: 'Scan a QR code' }).tap()
    expectCode('Scanned', SECRET)
  })

  it('asks for a fingerprint before its lock can be changed', () => {
    cy.mobile.addFingerprint()
    cy.mobile.getByRole('button', { name: 'Settings' }).tap()
    cy.mobile.getByTestId('auth_settings_security').tap()
    cy.mobile.getByText('App lock').tap()
    cy.mobile.getByRole('button', { name: 'OK' }).tap()
    cy.mobile.touchFingerprint({ match: false })
    cy.mobile.getByText('Not recognized').should('be.visible')
    cy.mobile.touchFingerprint()
    cy.mobile.getByRole('switch', { name: 'App lock' }).should('not.be.checked')
  })

  it('speaks French', () => {
    cy.mobile.launchApp({ language: 'fr', clearState: true })
    cy.mobile.getByText('Utiliser sans sauvegardes').tap()
  })
})

describe('Device commands', () => {
  beforeEach(() => {
    cy.mobile.launchApp({ clearState: true })
  })

  it('types accents and emoji, and replaces text', () => {
    cy.mobile.getByTestId('email').type('Zoë 🎉').should('have.value', 'Zoë 🎉')
    cy.mobile.getByTestId('email').type('!').should('have.value', 'Zoë 🎉!')
    cy.mobile.getByTestId('email').clear().should('have.value', '').type('ab{backspace}c').should('have.value', 'ac')
  })

  it('checks and unchecks', () => {
    cy.mobile.getByRole('checkbox').check().should('be.checked')
    cy.mobile.getByRole('checkbox').check().should('be.checked')
    cy.mobile.getByRole('checkbox').uncheck().should('not.be.checked')
  })

  it('works with ordinary Cypress queries too', () => {
    cy.get('[data-testid=title]').should('have.text', 'Sign in')
    cy.contains('button', 'Sign in').should('be.disabled')
    cy.mobile.getByText('Sign in').should('have.length', 2).first().should('be.visible')
  })

  it('hides the keyboard, then goes back out of the app', () => {
    cy.mobile.getByTestId('email').tap()
    cy.mobile.hideKeyboard()
    cy.mobile.getByTestId('email').should('be.visible')
    cy.mobile.back()
    cy.mobile.getByTestId('email').should('not.exist')
  })

  it('tells a long press from a tap', () => {
    cy.mobile.getByTestId('email').type('ada@example.com')
    cy.mobile.getByTestId('password').type('cypress123')
    cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
    cy.mobile.getByText('Order 3', { exact: true }).tap()
    cy.mobile.getByText('Options for').should('not.exist')
    cy.mobile.getByText('Order 3', { exact: true }).longPress()
    cy.mobile.getByText('Options for Order 3').should('be.visible')
  })

  it('leaves the app by home, by a link, and by closing it', () => {
    cy.mobile.home()
    cy.mobile.getByTestId('email').should('not.exist')
    cy.mobile.launchApp()
    cy.mobile.getByTestId('email').should('be.visible')
    cy.mobile.openUrl('tel:5550100')
    cy.mobile.getByTestId('email').should('not.exist')
    cy.mobile.launchApp()
    cy.mobile.getByTestId('email').should('be.visible')
    cy.mobile.terminateApp()
    cy.mobile.getByTestId('email').should('not.exist')
  })

  it('installs an app and saves a device screenshot', () => {
    cy.mobile.installApp('demo-app/demo.apk')
    cy.mobile.launchApp()
    cy.mobile.screenshot('login-screen')
    cy.readFile('cypress/screenshots/login-screen.png', null).then((png) => {
      expect(png.slice(1, 4).toString()).to.equal('PNG')
    })
  })
})

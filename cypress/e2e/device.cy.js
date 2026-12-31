describe('Device commands', () => {
  beforeEach(() => {
    cy.mobile.launchApp()
  })

  it('types accents and emoji, and replaces text', () => {
    cy.mobile.getByTestId('email').type('Zoë 🎉').should('have.value', 'Zoë 🎉')
    cy.mobile.getByTestId('email').type('!').should('have.value', 'Zoë 🎉!')
    cy.mobile.getByTestId('email').clear().should('have.value', '').type('ab{backspace}c').should('have.value', 'ac')
  })

  it('adds to a long text at its end, also after typing elsewhere', () => {
    const address = 'someone.with.quite.a.long.name.and.address@example.co'
    cy.mobile.getByTestId('email').type(address)
    cy.mobile.getByTestId('password').type('x')
    cy.mobile.getByTestId('email').type('m').should('have.value', `${address}m`)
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

  it('hiding the keyboard does nothing when there is none', () => {
    cy.mobile.hideKeyboard()
    cy.mobile.getByTestId('email').should('be.visible').tap()
    cy.mobile.hideKeyboard()
    cy.mobile.hideKeyboard()
    cy.mobile.getByTestId('email').should('be.visible')
  })

  it('hides the keyboard with another key when asked', () => {
    cy.mobile.getByTestId('email').type('ada@example.com')
    cy.mobile.hideKeyboard({ key: 'escape' })
    cy.mobile.getByTestId('email').should('have.value', 'ada@example.com').and('be.visible')
  })

  it('copies and pastes', () => {
    cy.mobile.getByTestId('email').type('ada@example.com').copy().clear().type('Hi ').paste()
    cy.mobile.getByTestId('email').should('have.value', 'Hi ada@example.com')
    cy.mobile.getByTestId('password').paste()
    cy.mobile.getByRole('button', { name: 'Sign in' }).should('be.enabled')
  })

  let startedWide
  const isWide = (win) => win.innerWidth > win.innerHeight

  it('turns the device', () => {
    cy.window().then((win) => { startedWide = isWide(win) })
    cy.mobile.rotate('landscape')
    cy.mobile.getByTestId('email').type('ada@example.com').should('have.value', 'ada@example.com')
    cy.mobile.hideKeyboard()
    cy.window().then((win) => { expect(win.innerWidth).to.be.greaterThan(win.innerHeight) })
    cy.mobile.getByRole('checkbox').check().should('be.checked')
    cy.mobile.screenshot('landscape')
    cy.mobile.rotate('portrait')
    cy.window().then((win) => { expect(win.innerWidth).to.be.lessThan(win.innerHeight) })
    cy.then(() => { if (!startedWide) cy.mobile.rotate('landscape') })
  })

  it('starts the next test the way the device was, upright or not', () => {
    cy.window().then((win) => { expect(isWide(win)).to.equal(startedWide) })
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

  it('removes the app and installs it again', () => {
    cy.mobile.uninstallApp()
    cy.mobile.uninstallApp() // Already gone, which is fine.
    cy.mobile.installApp('demo-app/demo.apk')
    cy.mobile.launchApp()
    cy.mobile.getByTestId('email').should('be.visible')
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

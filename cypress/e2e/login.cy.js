describe('Demo app login', () => {
  beforeEach(() => {
    cy.mobile.launchApp({ clearState: true })
  })

  it('signs in with a valid password', () => {
    cy.mobile.getByRole('button', { name: 'Sign in' }).should('be.disabled')
    cy.mobile.getByTestId('email').type('ada@example.com').should('have.value', 'ada@example.com')
    cy.mobile.getByTestId('password').type('cypress123')
    cy.mobile.getByRole('checkbox', { name: 'Remember me' }).check().should('be.checked')
    cy.mobile.getByRole('button', { name: 'Sign in' }).should('be.enabled').tap()
    cy.mobile.getByText('Welcome').should('be.visible').and('have.text', 'Welcome, ada@example.com')
    cy.mobile.getByTestId('email').should('not.exist')
  })

  it('shows an error for a wrong password, then recovers', () => {
    cy.mobile.getByPlaceholder('Email').type('ada@example.com')
    cy.mobile.getByPlaceholder('Password').type('nope{enter}')
    cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
    cy.mobile.getByTestId('error').should('have.text', 'Wrong email or password')
    cy.mobile.getByTestId('password').clear().type('cypress123')
    cy.mobile.getByRole('button', { name: 'Sign in' }).click()
    cy.mobile.getByText(/^Welcome, ada/).should('be.visible')
  })

  it('scrolls the order list and signs out through a dialog', () => {
    cy.mobile.getByTestId('email').type('ada@example.com')
    cy.mobile.getByTestId('password').type('cypress123')
    cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
    cy.mobile.getByText('Order 1', { exact: true }).should('be.visible')
    cy.mobile.swipe('up')
    cy.mobile.getByText('Order 1', { exact: true }).should('not.exist')
    cy.mobile.getByRole('button', { name: 'Sign out' }).tap()
    cy.mobile.getByText('Yes, sign out').tap()
    cy.mobile.getByTestId('title').should('have.text', 'Sign in')
  })
})

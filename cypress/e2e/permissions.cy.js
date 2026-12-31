describe('Permission alerts', () => {
  function turnOnNotifications(permissions) {
    cy.mobile.launchApp({ permissions })
    cy.mobile.getByTestId('email').type('ada@example.com')
    cy.mobile.getByTestId('password').type('cypress123')
    cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
    cy.mobile.getByRole('button', { name: 'Turn on notifications' }).tap()
  }

  it('allows them without showing an alert', () => {
    turnOnNotifications('allow')
    cy.mobile.getByText('Notifications are on').should('be.visible')
  })

  it('denies them without showing an alert', () => {
    turnOnNotifications({ notifications: 'deny' })
    cy.mobile.getByText('Notifications are off').should('be.visible')
  })

  it('asks again when the test says so, even if an earlier launch allowed everything', () => {
    cy.mobile.launchApp()
    turnOnNotifications('ask')
    cy.mobile.getByRole('button', { name: 'Allow', exact: true }).should('be.visible')
  })

  // Also shows that an answer from one test does not leak into the next.
  for (const [button, result] of [['Allow', 'on'], ['Don’t allow', 'off']]) {
    it(`shows the alert when asked to, and can answer "${button}"`, () => {
      turnOnNotifications('ask')
      cy.mobile.getByRole('button', { name: button, exact: true }).tap()
      cy.mobile.getByText(`Notifications are ${result}`).should('be.visible')
    })
  }
})

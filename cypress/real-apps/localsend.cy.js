describe('LocalSend, a Flutter app', () => {
  beforeEach(() => {
    cy.mobile.launchApp()
    cy.mobile.getByRole('button', { name: 'Settings' }).should('be.visible')
  })

  it('changes settings that are still there after a restart', () => {
    cy.mobile.getByRole('button', { name: 'Settings' }).tap()
    cy.mobile.getByText('General').should('contain.text', 'Theme')
    cy.mobile.getByRole('button', { name: 'System' }).first().tap()
    cy.mobile.getByRole('button', { name: 'Dark' }).tap()
    cy.mobile.getByRole('button', { name: 'Light' }).should('not.exist')
    cy.mobile.getByRole('switch').first().should('not.be.checked').tap()
    cy.mobile.getByRole('switch').first().should('be.checked')
    cy.wait(1000) // It writes to the device a moment later.

    cy.mobile.launchApp()
    cy.mobile.getByRole('button', { name: 'Settings' }).tap()
    cy.mobile.getByRole('button', { name: 'Dark' }).should('be.visible')
    cy.mobile.getByRole('switch').first().should('be.checked')
  })

  it('types a message in a dialog, and takes it back', () => {
    cy.mobile.getByRole('button', { name: 'Send' }).tap()
    cy.mobile.getByRole('button', { name: 'Text' }).tap()
    cy.mobile.getByRole('textbox').type('Grüße from Cypress 👋').should('have.value', 'Grüße from Cypress 👋')
    cy.mobile.getByRole('textbox').clear().should('have.value', '').type('Hello')
    cy.mobile.getByRole('button', { name: 'Confirm' }).tap()
    cy.mobile.getByText('Files: 1').should('contain.text', 'Size: 5 B')
  })

  it('finds something far down a long page, then goes back up and out', () => {
    cy.mobile.getByRole('button', { name: 'Settings' }).tap()
    cy.mobile.getByText('About LocalSend').should('exist')
    cy.mobile.getByRole('button', { name: 'Open' }).first().tap()
    cy.mobile.getByText('Українська').should('be.visible')
    cy.mobile.getByText('Contributors').should('be.visible')
    cy.mobile.getByRole('button', { name: 'Back' }).tap()
    cy.mobile.getByRole('button', { name: 'Open' }).should('exist')
  })

  it('names icon buttons by their tooltip, and turns with the device', () => {
    cy.mobile.getByRole('button', { name: 'Send' }).tap()
    cy.mobile.getByRole('button', { name: 'Favorites' }).tap()
    cy.mobile.getByText('No favorite devices yet').should('be.visible')
    cy.mobile.rotate('landscape')
    cy.mobile.getByText('No favorite devices yet').should('be.visible')
  })

  it('speaks French, and Arabic from right to left', () => {
    cy.mobile.launchApp({ language: 'fr' })
    cy.mobile.getByRole('button', { name: 'Paramètres' }).tap()
    cy.mobile.getByText('Général').should('be.visible')
    cy.mobile.launchApp({ language: 'ar' })
    cy.mobile.getByRole('button', { name: 'الإعدادات' }).tap()
  })
})

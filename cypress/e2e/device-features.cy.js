// Location, files and two-factor codes, beyond the examples: every source, and nothing left for the next test.
describe('Device features', () => {
  const sources = ['gps', 'fused', 'network']
  const expectPlace = (place) => sources.forEach((id) => cy.mobile.getByTestId(id).should('have.text', `${id}: ${place}`))

  it('reports a location to every source, including web pages, and can move', () => {
    cy.mobile.setLocation({ latitude: 48.8584, longitude: 2.2945 })
    cy.mobile.launchApp()
    cy.wait(2000) // An app that starts to listen later has to hear of it too.
    cy.mobile.openUrl('cypress-native-demo://location')
    expectPlace('48.8584, 2.2945')
    cy.mobile.getByText('web: 48.8584, 2.2945').should('be.visible')
    cy.mobile.setLocation({ latitude: -33.8568, longitude: 151.2153 })
    expectPlace('-33.8568, 151.2153')
    cy.mobile.getByText('web: -33.8568, 151.2153').should('be.visible')
  })

  it('goes back to the real location for the next test', () => {
    cy.mobile.launchApp()
    cy.mobile.openUrl('cypress-native-demo://location')
    cy.mobile.getByTestId('gps', { timeout: 15000 }).should('not.have.text', 'gps: waiting').and('not.contain.text', '151.2153')
  })

  it('leaves the location alone if the app may not use it', () => {
    cy.mobile.launchApp({ permissions: { location: 'deny' } })
    cy.mobile.setLocation({ latitude: 48.8584, longitude: 2.2945 })
    cy.mobile.openUrl('cypress-native-demo://location')
    cy.mobile.getByTestId('gps').should('have.text', 'gps: not allowed')
  })

  const chooseDocument = () => {
    cy.mobile.openUrl('cypress-native-demo://files')
    cy.mobile.getByText('Choose document').tap()
    cy.mobile.getByLabel('Search').should('be.visible')
  }

  it('offers photos and documents, also when added twice', () => {
    cy.mobile.launchApp()
    cy.mobile.addFile('cypress/fixtures/receipt.png')
    cy.mobile.addFile('cypress/fixtures/receipt.png')
    cy.mobile.addFile("cypress/fixtures/order's list.csv")
    chooseDocument()
    cy.mobile.getByText('receipt.png').should('have.length', 1)
    cy.mobile.getByText("order's list.csv").should('have.length', 1).tap()
    cy.mobile.getByTestId('status').should('contain.text', "Chose order's list.csv, 23 bytes")
  })

  it('removes them for the next test', () => {
    cy.mobile.launchApp()
    chooseDocument()
    cy.mobile.getByText('receipt.png').should('not.exist')
    cy.mobile.getByText("order's list.csv").should('not.exist')
  })

  it('makes two-factor codes of other kinds, without a device', () => {
    const secret = 'JBSWY3DPEHPK3PXP'
    cy.mobile.totp(secret).should('match', /^\d{6}$/)
    cy.mobile.totp(secret, { digits: 8, period: 60, algorithm: 'SHA256' }).should('match', /^\d{8}$/)
  })
})

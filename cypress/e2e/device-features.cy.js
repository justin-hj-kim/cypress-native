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

describe('camera', () => {
  // The picture has a red, a green, a blue and a see-through part. That one has to be white, not black.
  const upright = 'Sees red, green, blue, white'
  const open = (query = '') => {
    cy.mobile.launchApp()
    cy.mobile.openUrl(`cypress-native-demo://camera${query}`)
  }

  it('sees a picture, and another one while the camera is open', () => {
    cy.mobile.setCamera('cypress/fixtures/colors.png')
    open()
    cy.mobile.getByTestId('status').should('have.text', upright)
    cy.mobile.setCamera('cypress/fixtures/receipt.png')
    cy.mobile.getByTestId('status').should('not.have.text', upright)
    cy.mobile.setCamera('cypress/fixtures/colors.png')
    cy.mobile.getByTestId('status').should('have.text', upright)
  })

  it('does not see it in the next test', () => {
    open()
    cy.mobile.getByTestId('status').should('contain.text', 'Sees').and('not.have.text', upright)
  })

  it('sees it upright when the screen turns, before and after', () => {
    open()
    cy.mobile.rotate('landscape')
    cy.mobile.setCamera('cypress/fixtures/colors.png')
    cy.mobile.getByTestId('status').should('have.text', upright)
    cy.mobile.rotate('portrait')
    cy.mobile.getByTestId('status').should('have.text', upright)
  })

  it('sees it in an app that films in 16:9', () => {
    cy.mobile.setCamera('cypress/fixtures/colors.png')
    open('?wide')
    cy.mobile.getByTestId('status').should('have.text', upright)
  })
})

describe('offline mode', () => {
  // The app tries to reach the server that this page comes from.
  const open = () => {
    cy.mobile.launchApp()
    cy.mobile.openUrl(`cypress-native-demo://network?port=${window.top.location.port}`)
  }
  const load = (result) => {
    cy.mobile.getByText('Load', { exact: true }).tap()
    cy.mobile.getByTestId('status').should('have.text', result)
  }

  it('cuts the app off while it runs, and connects it again', () => {
    open()
    load('Loaded')
    cy.mobile.getByText('web: online').should('be.visible')
    cy.mobile.setOffline()
    load('No connection') // At once, without waiting for Android.
    cy.mobile.getByTestId('network').should('have.text', 'Android: online offline')
    cy.mobile.getByText('web: offline').should('be.visible')
    cy.mobile.setOffline(false)
    load('Loaded')
    cy.mobile.getByText('web: online').should('be.visible')
  })

  it('starts an app without a connection', () => {
    cy.mobile.setOffline()
    open()
    load('No connection')
    cy.mobile.getByTestId('network').should('have.text', 'Android:')
  })

  it('is online again in the next test, without another change', () => {
    open()
    load('Loaded')
    cy.wait(3000)
    cy.mobile.getByTestId('network').should('have.text', 'Android: online')
  })
})

describe('app language', () => {
  const expectLanguage = (greeting, code) => {
    cy.mobile.openUrl('cypress-native-demo://language')
    cy.mobile.getByTestId('status').should('have.text', greeting)
    cy.mobile.getByTestId('network').should('have.text', `code: ${code}`)
    cy.mobile.getByText(`web: ${code}`).should('be.visible')
  }

  it('starts the app in another language, and keeps it for the rest of the test', () => {
    cy.mobile.launchApp({ language: 'pt-br' })
    expectLanguage('Bom dia', 'pt-BR')
    cy.mobile.launchApp()
    expectLanguage('Bom dia', 'pt-BR')
    cy.mobile.launchApp({ language: 'ar' }) // Written from right to left.
    expectLanguage('صباح الخير', 'ar')
  })

  it('is back in the language of the device in the next test, also with the data kept', () => {
    cy.mobile.launchApp({ clearState: false })
    expectLanguage('Good morning', 'en-US')
  })
})

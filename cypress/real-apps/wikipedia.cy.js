// Runs against the live Wikipedia app, whose content changes daily. The tests read what is on the screen and
// check that the app agrees with itself, instead of expecting particular content.
const SLOW = { timeout: 20_000 } // Waiting on Wikipedia's servers, not on the device.

/** A promotion can open in front of the first article, depending on the time of year. */
function closePromotionIfShown() {
  cy.mobile.getByLabel(/^(Close|Save)$/, SLOW).first().then(($first) => {
    if ($first.attr('aria-label') === 'Close') cy.wrap($first).tap()
  })
  cy.mobile.getByTestId('page_save', SLOW).should('be.visible')
}

beforeEach(() => {
  cy.mobile.launchApp()
  for (const page of ['All the world', 'Data & Privacy', 'Read in more than']) {
    cy.mobile.getByText(page, SLOW).should('be.visible')
    cy.mobile.getByLabel('Forward').tap()
  }
  cy.mobile.getByText('Skip').tap()
})

it("opens today's featured article, whatever it is", () => {
  cy.mobile.getByText('Featured article', { exact: true, ...SLOW }).should('be.visible')
  // The card is labelled with the article's title as HTML.
  cy.mobile.getByLabel(/mw-page-title-main/, SLOW).first().then(($card) => {
    const title = new DOMParser().parseFromString($card.attr('aria-label'), 'text/html').body.textContent
    cy.wrap($card).tap()
    closePromotionIfShown()
    cy.mobile.getByRole('heading', { name: title, exact: true, ...SLOW }).should('be.visible')
  })
})

it('finds an article, reads it and saves it for later', () => {
  cy.mobile.getByText('Search', { exact: true }).tap()
  cy.mobile.getByText('A Faster way to Search').should('be.visible')
  cy.mobile.getByLabel('Close').tap()

  cy.mobile.getByText('Search Wikipedia').tap()
  cy.mobile.getByPlaceholder('Search Wikipedia').type('Golden Gate Bridge')
  cy.mobile.hideKeyboard() // Must not close the search or its results.
  cy.mobile.hideKeyboard()
  cy.mobile.getByRole('button', { name: /^Golden Gate Bridge /, ...SLOW }).first().tap()
  closePromotionIfShown()
  cy.mobile.getByRole('heading', { name: 'Golden Gate Bridge', exact: true, ...SLOW }).should('be.visible')
  cy.mobile.getByText('suspension bridge').first().should('be.visible')

  cy.mobile.getByText('Got it').tap()

  // Down one swipe at a time, then straight to the far end of the article and back.
  cy.mobile.swipeUntil('up', { role: 'heading', name: 'History', exact: true }).should('be.visible')
  cy.mobile.getByRole('heading', { name: 'References' }).first().should('be.visible')
  cy.mobile.getByRole('heading', { name: 'Golden Gate Bridge', exact: true }).should('be.visible')

  cy.mobile.getByTestId('page_save').tap()
  cy.mobile.getByLabel('Saved').should('be.visible')
  cy.mobile.back()

  cy.mobile.getByLabel('Navigate up').tap()
  cy.mobile.getByPlaceholder('Search Wikipedia').should('have.value', 'Golden Gate Bridge')
  cy.mobile.getByLabel('Navigate up').tap()
  cy.mobile.getByText('Saved', { exact: true }).tap()
  cy.mobile.getByText('All articles').should('be.visible')
  cy.mobile.getByText('Golden Gate Bridge', { exact: true }).should('be.visible')
})

it('says that it is offline, and searches once it is back', () => {
  cy.mobile.getByText('Search', { exact: true }).tap()
  cy.mobile.getByText('A Faster way to Search').should('be.visible')
  cy.mobile.getByLabel('Close').tap()
  cy.mobile.setOffline()
  cy.mobile.getByText('Search Wikipedia').tap()
  cy.mobile.getByPlaceholder('Search Wikipedia').type('Golden Gate Bridge')
  cy.mobile.getByText('Cannot connect to internet', SLOW).should('be.visible')
  cy.mobile.setOffline(false)
  cy.mobile.getByRole('button', { name: 'Retry' }).tap()
  cy.mobile.getByRole('button', { name: /^Golden Gate Bridge /, ...SLOW }).should('exist')
})

it('speaks French', () => {
  cy.mobile.launchApp({ language: 'fr', clearState: true })
  cy.mobile.getByText('Tout le savoir du monde', SLOW).should('be.visible')
  cy.mobile.getByLabel('Suivant').tap()
})

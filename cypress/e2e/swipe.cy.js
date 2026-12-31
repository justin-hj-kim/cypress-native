// Screens that are hard to swipe: a header and footer on top of the content, a row that moves sideways,
// a list inside a page, and a feed that never ends.
describe('Swiping', () => {
  const open = (screen) => {
    cy.mobile.launchApp()
    cy.mobile.openUrl(`cypress-native-demo://${screen}`)
  }
  const expectTapped = (name) => cy.mobile.getByTestId('status').should('have.text', `Tapped ${name}`)

  describe('without being asked', () => {
    it('reaches elements anywhere on a page, and never touches the header or footer instead', () => {
      open('page')
      for (const name of ['Place order', 'Product 1', 'Product 12', 'Filter 14', 'Product 9', 'Filter 1']) {
        cy.mobile.getByText(name, { exact: true }).tap()
        expectTapped(name)
      }
    })

    it('fills in a form at the bottom of a page', () => {
      open('page')
      cy.mobile.getByText('Accept terms').should('be.visible').check().should('be.checked')
      cy.mobile.getByTestId('note').type('Ring twice').should('have.value', 'Ring twice')
    })

    it('finds a row that is not loaded yet, below and then above', () => {
      cy.mobile.launchApp()
      cy.mobile.getByTestId('email').type('ada@example.com')
      cy.mobile.getByTestId('password').type('cypress123')
      cy.mobile.hideKeyboard() // On a short screen it pushes the button away.
      cy.mobile.getByRole('button', { name: 'Sign in' }).tap()
      cy.mobile.getByText('Order 38').should('be.visible')
      cy.mobile.getByText('Order 2', { exact: true }).longPress()
      cy.mobile.getByText('Options for Order 2').should('be.visible')
    })

    it('stays where it is when an element should not be there, or when told to', () => {
      open('feed')
      cy.mobile.getByText('Post 1', { exact: true }).should('be.visible')
      cy.mobile.getByText('Post 40').should('not.exist')
      cy.mobile.getByText('Post 40', { autoSwipe: false }).should('have.length', 0)
      cy.mobile.getByText('Post 1', { exact: true, autoSwipe: false }).should('be.visible')
    })
  })

  describe('when asked', () => {
    it('swipes a row sideways', () => {
      open('page')
      cy.mobile.getByTestId('filters').swipe('left')
      cy.get('[data-testid=filters]').contains('Filter 1').should('not.be.visible')
      cy.mobile.getByTestId('filters').swipeUntil('left', { text: 'Filter 13' }).tap()
      expectTapped('Filter 13')
      cy.mobile.getByTestId('filters').swipeUntil('right', { text: 'Filter 2', exact: true }).tap()
      expectTapped('Filter 2')
    })

    it('swipes a list inside a page, and the page around it', () => {
      open('page')
      cy.mobile.getByTestId('reviews').swipeUntil('up', { text: 'Review 27' }).should('be.visible')
      cy.mobile.swipeUntil('up', { role: 'button', name: 'Place order' }).tap()
      expectTapped('Place order')
      cy.mobile.swipeUntil('down', { text: 'Product 2', exact: true }).tap()
      expectTapped('Product 2')
    })

    it('swipes through a feed that loads more as it goes', () => {
      open('feed')
      cy.mobile.swipeUntil('up', { text: 'Post 75' }).tap()
      expectTapped('Post 75')
      cy.mobile.swipe('down')
      cy.mobile.swipe('down')
      cy.mobile.getByText('Post 75', { exact: true, autoSwipe: false }).should('not.exist')
    })
  })
})

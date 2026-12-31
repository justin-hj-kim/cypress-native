// Screens built differently from the ones in swipe.cy.js, to catch anything that only works there.
describe('Hard screens', () => {
  const open = (screen) => {
    cy.mobile.launchApp()
    cy.mobile.openUrl(`cypress-native-demo://${screen}`)
  }
  const expectTapped = (name) => cy.mobile.getByTestId('status').should('have.text', `Tapped ${name}`)

  for (const [page, kind] of [['web', 'a web page'], ['web?inner', 'a web page that scrolls in a box of its own']]) {
    it(`never taps the fixed bars of ${kind} instead of a row`, () => {
      open(page)
      // Item 11 starts under the footer. The others end up at the top, middle and bottom as the page moves.
      for (const name of ['Item 11', 'Item 20', 'Item 12', 'Item 30', 'Item 1', 'Menu', 'Item 10']) {
        cy.mobile.getByText(name, { exact: true }).tap()
        expectTapped(name)
      }
    })
  }

  it('searches the larger of two lists by itself, and the other when asked', () => {
    open('panes')
    cy.mobile.getByText('Message 38').tap()
    expectTapped('Message 38')
    cy.mobile.getByTestId('folders').swipeUntil('up', { text: 'Folder 35' }).tap()
    expectTapped('Folder 35')
  })

  it('taps the rows around and under a floating button, and the button itself', () => {
    open('floating')
    for (const name of ['Message 7', 'Message 8', 'Message 9', 'Message 40', 'Message 38']) {
      cy.mobile.getByText(name, { exact: true }).tap()
      expectTapped(name)
    }
    cy.mobile.getByLabel('New message').tap()
    expectTapped('New message')
  })

  it('tells a double tap from two taps', () => {
    open('floating')
    for (const [command, result] of [['dblclick', 'Liked'], ['tap', 'Opened'], ['doubleTap', 'Liked']]) {
      cy.mobile.getByTestId('photo')[command]()
      cy.mobile.getByTestId('status').should('have.text', `${result} photo`)
    }
  })

  it('closes the keyboard with its own Done key', () => {
    open('floating')
    cy.mobile.getByTestId('search').type('hello')
    cy.mobile.hideKeyboard({ key: 'enter' })
    cy.mobile.getByTestId('search').should('have.value', 'hello')
  })

  it('waits for a feed that takes 3 seconds to load more and shows no spinner', () => {
    cy.task('slowServer', 3000).then((server) => open(`feed?server=${encodeURIComponent(server)}`))
    cy.mobile.swipeUntil('up', { text: 'Post 50' }).tap()
    expectTapped('Post 50')
  })

  it('taps a field once, however long it takes to react', () => {
    open('slow?ms=1600')
    cy.mobile.getByTestId('late').type('Hello').should('have.value', 'Hello')
    cy.mobile.getByTestId('status').should('have.text', 'Late taps: 1')
    cy.mobile.getByTestId('frozen').type('Hello').should('have.value', 'Hello')
    cy.mobile.getByTestId('status').should('have.text', 'Frozen taps: 1')
  })

  it('types into the search screen that a field opens', () => {
    open('slow?ms=1600')
    cy.mobile.getByTestId('opener').tap()
    cy.mobile.getByTestId('search').type('Hello').should('have.value', 'Hello')
    cy.mobile.getByTestId('opened').should('have.text', 'Opened 1')
  })
})

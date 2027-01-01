// Joplin is built with React Native. Its notes and its editor are web pages inside the app, and its side menu
// stays behind the page when closed. Everything here works without an account.
beforeEach(() => {
  cy.mobile.launchApp()
  cy.mobile.getByText('1. Welcome to Joplin!').should('be.visible')
})

/** Asked the first time a note opens. */
const declineLocation = () => {
  cy.mobile.getByText('Save geolocation?').should('be.visible')
  cy.mobile.getByRole('button', { name: 'No', exact: true }).tap()
}

it('writes a note, reads it, and finds it again', () => {
  cy.mobile.getByLabel('Add new').tap()
  cy.mobile.getByRole('button', { name: 'New note' }).tap()
  declineLocation()
  cy.mobile.getByText('Keep it enabled').tap()

  cy.mobile.getByPlaceholder('Add title').type('Groceries')
  // The editor is a web page, which says it has focus even while the title has it.
  cy.mobile.getByPlaceholder('Markdown editor').type('Milk and **bread**{enter}Eggs')
  cy.mobile.getByPlaceholder('Add title').type(' for Friday').should('have.value', 'Groceries for Friday')
  cy.mobile.getByPlaceholder('Markdown editor').type(' and ham')
  cy.mobile.hideKeyboard()
  cy.mobile.getByLabel('Stop editing').tap()
  cy.mobile.getByText('bread', { exact: true }).should('be.visible')

  cy.mobile.getByLabel('Back').tap()
  cy.mobile.getByText('Groceries for Friday', { exact: true }).should('be.visible')

  cy.wait(10_000) // Joplin prepares new notes for its search in the background, and does not refresh the results.
  cy.mobile.getByLabel('Search').last().tap()
  cy.mobile.getByTestId('search-bar').type('eggs')
  // While the keyboard is open, the first tap on this list only closes it. The Cypress log says so.
  // Other tests should call cy.mobile.hideKeyboard() here instead.
  const notes = []
  cy.on('log:changed', ({ message }) => { if (/only closed the keyboard/.test(message)) notes.push(message) })
  cy.mobile.getByText('Groceries for Friday', { exact: true }).tap()
  cy.wrap(notes).should('not.be.empty').then(() => { notes.length = 0 })
  cy.mobile.getByText('Groceries for Friday', { exact: true }).tap()
  cy.mobile.getByText('bread', { exact: true }).should('be.visible')
  cy.wrap(notes).should('be.empty') // The second tap opened the note.
})

it('reads a long note to its end and back', () => {
  cy.mobile.getByText('1. Welcome to Joplin!').tap()
  declineLocation()
  cy.mobile.getByRole('heading', { name: 'Joplin is divided into three parts' }).should('be.visible')
  cy.mobile.getByRole('heading', { name: 'Welcome to Joplin!', exact: true }).should('be.visible')
})

it('changes a setting that is still there after a restart', () => {
  cy.mobile.getByLabel('Sidebar').tap()
  cy.mobile.getByRole('button', { name: 'Configuration' }).tap()
  cy.mobile.getByRole('button', { name: 'More information' }).should('be.visible') // At the end of the list.
  cy.mobile.getByRole('button', { name: /^Appearance/ }).tap()
  cy.mobile.getByRole('switch').eq(1).should('not.be.checked').check().should('be.checked')
  cy.mobile.getByLabel('Save changes').tap().should('be.disabled')
  cy.wait(2000) // Joplin shows it as saved a moment before it has written it to the device.

  cy.mobile.launchApp() // Keeps the data, because it is not the first launch of this test.
  cy.mobile.getByLabel('Sidebar').tap()
  cy.mobile.getByRole('button', { name: 'Configuration' }).tap()
  cy.mobile.getByRole('button', { name: /^Appearance/ }).tap()
  cy.mobile.getByRole('switch').eq(1).should('be.checked')
})

it('does not touch the closed side menu, which is behind the page', () => {
  cy.on('fail', (error) => {
    expect(error.message).to.contain('covers it')
    return false
  })
  cy.mobile.getByRole('button', { name: 'New Notebook' }).tap()
  cy.then(() => { throw new Error('The menu is closed, so this should have failed') })
})

it('speaks French', () => {
  cy.mobile.launchApp({ language: 'fr', clearState: true })
  cy.mobile.getByText('1. Bienvenue dans Joplin !').should('be.visible')
  cy.mobile.getByLabel('Barre latérale').tap()
})

// Every test here has to FAIL. They prove that checks are real and errors are readable.
// Run with: npm run cy:must-fail
describe('must fail', { defaultCommandTimeout: 1200 }, () => {
  beforeEach(() => { cy.mobile.launchApp({ clearState: true }) })

  it('element that is not there', () => { cy.mobile.getByTestId('no-such-id') })
  it('wrong text', () => { cy.mobile.getByTestId('title').should('have.text', 'Sign up') })
  it('asserting absence of something present', () => { cy.mobile.getByTestId('email').should('not.exist') })
  it('tapping a disabled button', () => { cy.mobile.getByRole('button', { name: 'Sign in' }).tap() })
  it('tapping an ambiguous match', () => { cy.mobile.getByText('Sign in').tap() })
  it('typing into something that is not a field', () => { cy.mobile.getByTestId('title').type('hello') })
  it('unsupported command on a device element', () => { cy.mobile.getByTestId('title').dblclick() })
  it('app that is not installed', () => { cy.mobile.launchApp('com.example.missing') })
})

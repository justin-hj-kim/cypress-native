import type { MobileNode } from '../driver/types'

export type Match = string | RegExp
export interface TextOptions { exact?: boolean }

export type Locator =
  | { by: 'testId'; value: string }
  | { by: 'text' | 'label' | 'placeholder'; value: Match; exact?: boolean }
  | { by: 'role'; value: string; name?: Match; exact?: boolean }

const METHODS = {
  testId: 'getByTestId', text: 'getByText', label: 'getByLabel', placeholder: 'getByPlaceholder', role: 'getByRole',
}

function textMatches(actual: string | undefined, wanted: Match, exact?: boolean): boolean {
  if (actual === undefined) return false
  if (wanted instanceof RegExp) return new RegExp(wanted.source, wanted.flags.replace(/[gy]/g, '')).test(actual)
  return exact ? actual === wanted : actual.includes(wanted)
}

function allText(node: MobileNode): string {
  return [node.text, ...node.children.map(allText)].filter(Boolean).join(' ')
}

export function matches(node: MobileNode, locator: Locator): boolean {
  switch (locator.by) {
    case 'testId': return node.testId === locator.value
    case 'text': return textMatches(node.text, locator.value, locator.exact)
    case 'label': return textMatches(node.label, locator.value, locator.exact)
    case 'placeholder': return textMatches(node.placeholder, locator.value, locator.exact)
    case 'role': {
      if (node.role !== locator.value) return false
      if (locator.name === undefined) return true
      // Same order screen readers use: the label, then the text, then the text inside.
      return textMatches(node.label ?? node.text ?? allText(node), locator.name, locator.exact)
    }
  }
}

const show = (value: Match) => (value instanceof RegExp ? String(value) : `'${value}'`)

export function describeArguments(locator: Locator): string {
  const extras = [
    locator.by === 'role' && locator.name !== undefined && `name: ${show(locator.name)}`,
    locator.by !== 'testId' && locator.exact && 'exact: true',
  ].filter(Boolean)
  return show(locator.value) + (extras.length ? `, { ${extras.join(', ')} }` : '')
}

export function describe(locator: Locator): string {
  return `${METHODS[locator.by]}(${describeArguments(locator)})`
}

export function methodName(locator: Locator): string {
  return METHODS[locator.by]
}

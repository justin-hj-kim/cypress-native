import type { SpecialKey } from '../driver/types'
import type { ElementAction } from '../protocol'

const SPECIAL: Record<string, SpecialKey> = { enter: 'enter', backspace: 'backspace', del: 'del', selectall: 'selectAll' }

/** Splits cy.type() text such as "hello{enter}" the way Cypress does. `{{}` types a literal brace. */
export function parseKeys(text: string, parseSpecial = true): (ElementAction & { kind: 'type' })['keys'] {
  if (!parseSpecial) return [{ text }]
  const parts = text.split(/(\{[^{}]+\}|\{\{\})/).filter(Boolean)
  const keys: (ElementAction & { kind: 'type' })['keys'] = []
  for (const part of parts) {
    const previous = keys[keys.length - 1]
    const literal = part === '{{}' ? '{' : /^\{[^{}]+\}$/.test(part) ? undefined : part
    if (literal === undefined) {
      const special = SPECIAL[part.slice(1, -1).toLowerCase()]
      if (!special) {
        throw new Error(`cy.type() does not support ${part} on a device. Use {enter}, {backspace}, {del} or {selectAll}, ` +
          'or pass { parseSpecialCharSequences: false } to type it literally.')
      }
      keys.push({ special })
    } else if (previous && 'text' in previous) previous.text += literal
    else keys.push({ text: literal })
  }
  return keys
}

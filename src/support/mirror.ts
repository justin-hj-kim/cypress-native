import type { MobileNode, Snapshot } from '../driver/types'
import type { Target } from '../protocol'

/**
 * Shows the device screen in the Cypress app pane: a screenshot, with one invisible page element
 * on top for each native element. Cypress assertions, retries and time travel work on those.
 */

const ROOT_ID = 'cypress-native-screen'
const TAGS: Record<string, string> = { button: 'button', textbox: 'input', checkbox: 'input', radio: 'input', switch: 'input' }

const nodes = new WeakMap<Element, MobileNode>()
/** Elements live as long as the native element they mirror, so subjects stay attached between commands. */
let elements = new Map<string, HTMLElement>()
let current: Snapshot | undefined
let lastImage: string | undefined

function appDocument(): Document {
  return Cypress.$('body')[0].ownerDocument
}

export function render(snapshot: Snapshot): void {
  const doc = appDocument()
  let root = doc.getElementById(ROOT_ID)
  if (snapshot.image) lastImage = snapshot.image
  if (root && current?.hash === snapshot.hash && !snapshot.image) return
  if (!root) {
    elements = new Map()
    doc.head.innerHTML = '<style>' +
      `html,body{margin:0;height:100%;background:#111}#${ROOT_ID}{position:relative;overflow:hidden;margin:0 auto}` +
      `#${ROOT_ID} *{position:absolute;box-sizing:border-box;margin:0;padding:0;border:0;background:none;` +
      'color:transparent;font-size:1px;appearance:none;outline:0}' +
      `#${ROOT_ID}>img{inset:0;width:100%;height:100%}#${ROOT_ID}>.touch{width:28px;height:28px;margin:-14px;` +
      'border-radius:50%;background:rgba(75,85,235,.45);border:2px solid #4b55eb}</style>'
    root = doc.createElement('div')
    root.id = ROOT_ID
    doc.body.replaceChildren(root)
  }
  current = snapshot
  const { width, height, scale } = snapshot.screen
  root.style.width = `${width / scale}px`
  root.style.height = `${height / scale}px`

  const image = root.querySelector('img') ?? doc.createElement('img')
  if (lastImage) image.src = `data:image/jpeg;base64,${lastImage}`
  const seen = new Map<string, HTMLElement>()
  const children = snapshot.roots.map((node) => toElement(doc, node, 0, 0, scale, seen))
  elements = seen
  root.replaceChildren(image, ...children)
}

function toElement(
  doc: Document, node: MobileNode, parentX: number, parentY: number, scale: number, seen: Map<string, HTMLElement>,
): HTMLElement {
  const tag = TAGS[node.role ?? ''] ?? 'div'
  const known = elements.get(node.id)
  const element = known?.localName === tag ? known : doc.createElement(tag)
  seen.set(node.id, element)
  nodes.set(element, node)

  const [x, y, width, height] = node.bounds
  Object.assign(element.style, {
    left: `${(x - parentX) / scale}px`,
    top: `${(y - parentY) / scale}px`,
    width: `${width / scale}px`,
    height: `${height / scale}px`,
    visibility: node.visible ? 'visible' : 'hidden',
  })
  setAttribute(element, 'data-testid', node.testId)
  setAttribute(element, 'role', node.role)
  setAttribute(element, 'aria-label', node.label)
  setAttribute(element, 'data-native-type', node.nativeType)
  setAttribute(element, 'data-focused', node.focused ? 'true' : undefined)

  const children = node.children.map((child) => toElement(doc, child, x, y, scale, seen))
  if (element.localName === 'input') {
    const input = element as HTMLInputElement
    const isText = node.role === 'textbox'
    input.type = isText ? 'text' : node.role === 'radio' ? 'radio' : 'checkbox'
    input.disabled = !node.enabled
    input.value = node.text ?? ''
    setAttribute(input, 'placeholder', node.placeholder)
    if (!isText) input.checked = !!node.checked
  } else {
    if (element.localName === 'button') (element as HTMLButtonElement).disabled = !node.enabled
    else setAttribute(element, 'aria-disabled', node.enabled ? undefined : 'true')
    element.replaceChildren(...(node.text ? [node.text] : []), ...children)
  }
  return element
}

function setAttribute(element: Element, name: string, value?: string): void {
  if (value === undefined) element.removeAttribute(name)
  else element.setAttribute(name, value)
}

/** Shows where the last touch landed, for the command log's "before" picture. */
export function markTouch([x, y]: [number, number]): () => void {
  const doc = appDocument()
  const mark = doc.createElement('div')
  mark.className = 'touch'
  const scale = current?.screen.scale ?? 1
  Object.assign(mark.style, { left: `${x / scale}px`, top: `${y / scale}px` })
  doc.getElementById(ROOT_ID)?.append(mark)
  return () => mark.remove()
}

export function mirroredElements(within?: Element): HTMLElement[] {
  const root = within ?? appDocument().getElementById(ROOT_ID)
  return root ? [...root.querySelectorAll<HTMLElement>('*')].filter((element) => nodes.has(element)) : []
}

export function nodeOf(element: Element | undefined): MobileNode | undefined {
  return element && nodes.get(element)
}

/** What stands for the same native element now. One that was gone for a moment, such as behind the keyboard, is a new one. */
export const currentElement = (element: HTMLElement): HTMLElement => elements.get(nodes.get(element)?.id ?? '') ?? element

export function targetOf(node: MobileNode): Target {
  return { id: node.id, testId: node.testId, text: node.text, label: node.label, editable: node.role === 'textbox' }
}

export function layoutSize(): { width: number; height: number } | undefined {
  if (!current) return undefined
  const { width, height, scale } = current.screen
  return { width: Math.round(width / scale), height: Math.round(height / scale) }
}

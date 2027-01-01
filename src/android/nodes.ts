import type { Bounds, MobileNode, SwipeDirection } from '../driver/types'

/** An element as the on-device helper reports it. Flags are only present when true. */
export interface AndroidNode {
  id: string
  class: string
  package: string
  resourceId?: string
  text?: string
  label?: string
  hint?: string
  checked?: boolean
  clickable?: true
  disabled?: true
  hidden?: true
  focused?: true
  editable?: true
  password?: true
  heading?: true
  swipes?: SwipeDirection[]
  layer?: number
  bounds: Bounds
  children?: AndroidNode[]
}

const ROLES: Record<string, string> = {
  Button: 'button', ImageButton: 'button', FloatingActionButton: 'button',
  EditText: 'textbox', AutoCompleteTextView: 'textbox',
  CheckBox: 'checkbox', Switch: 'switch', ToggleButton: 'switch', RadioButton: 'radio',
  ImageView: 'img', SeekBar: 'slider', ProgressBar: 'progressbar', Spinner: 'combobox',
  ListView: 'list', GridView: 'grid', RecyclerView: 'list',
}

function roleOf(node: AndroidNode): string | undefined {
  if (node.editable) return 'textbox'
  if (node.heading) return 'heading'
  const role = ROLES[node.class.split('.').pop()!]
  if (role && role !== 'img') return role
  // Compose, React Native and Flutter draw their own buttons as plain clickable views, or as images if they show an icon.
  if (node.clickable && /\.(View|ViewGroup|FrameLayout|ImageView)$/.test(node.class)) return 'button'
  return role
}

/** `com.example:id/email` becomes `email`. Compose and React Native ids have no prefix to remove. */
function testIdOf(resourceId?: string): string | undefined {
  return resourceId?.replace(/^[\w.]+:id\//, '')
}

export function toMobileNode(node: AndroidNode): MobileNode {
  return {
    id: node.id,
    role: roleOf(node),
    nativeType: node.class,
    testId: testIdOf(node.resourceId),
    text: node.text,
    label: node.label,
    placeholder: node.hint,
    checked: node.checked,
    enabled: !node.disabled,
    visible: !node.hidden && node.bounds[2] > 0 && node.bounds[3] > 0,
    focused: !!node.focused,
    password: !!node.password,
    clickable: node.clickable,
    swipes: node.swipes,
    layer: node.layer,
    bounds: node.bounds,
    children: (node.children ?? []).map(toMobileNode),
  }
}

/**
 * A window's elements, with focus where key presses really go. A web page keeps saying its field has focus after the
 * user has moved to a field outside the page, and Android's own findFocus() believes it.
 */
export function toMobileTree(root: AndroidNode, hasKeyboard: boolean, isFlutter = false): MobileNode {
  const tree = toMobileNode(root)
  if (isFlutter) readAsFlutter(tree, hasKeyboard)
  const inWeb: MobileNode[] = []
  let isElsewhere = false
  const visit = (node: MobileNode, isInWeb: boolean) => {
    if (node.focused && isInWeb) inWeb.push(node)
    const isWeb = isInWeb || node.nativeType === WEB_VIEW
    if (node.focused && !isWeb && !holdsWebView(node)) isElsewhere = true
    for (const child of node.children) visit(child, isWeb)
  }
  visit(tree, false)
  for (const node of inWeb) {
    node.focused = !isElsewhere && hasKeyboard
    node.maybeFocused = !isElsewhere && !hasKeyboard
  }
  return tree
}

/**
 * Flutter draws everything itself, and describes it to Android differently from other apps:
 * - The text on the screen is given as labels, so here it counts as both.
 * - The name and test id of a text field, and the name of an icon button, are on an element around it.
 * - That element can call itself a text field too.
 * - After a swipe closed the keyboard, a field can keep saying that it has focus while it ignores all typing.
 */
function readAsFlutter(node: MobileNode, hasKeyboard: boolean): void {
  // Native views and web pages can be part of a Flutter app. Only native views tell their drawing order.
  if (node.nativeType === WEB_VIEW) return
  node.children.forEach((child) => readAsFlutter(child, hasKeyboard))
  if (node.layer !== undefined) return
  if (node.role === 'textbox' && node.focused && !hasKeyboard) Object.assign(node, { focused: false, maybeFocused: true })
  if (node.role !== 'textbox') node.text ??= node.label
  const control = (isNamed(node) || node.placeholder) && !node.swipes ? controlInside(node) : undefined
  if (!control) return
  if (!control.testId) [control.testId, node.testId] = [node.testId, undefined]
  if (!control.label) {
    control.label = node.label
    if (control.role !== 'textbox') control.text ??= node.label
    node.label = node.text = undefined
  }
  if (control.role === 'textbox') {
    if (!control.placeholder) [control.placeholder, node.placeholder] = [node.placeholder, undefined]
    if (node.role === 'textbox') node.role = undefined
  }
}

const isNamed = (node: MobileNode) => !!(node.testId || node.label || node.text)

/** The text field or button that an element's name is for: the only one in it, with nothing else in it that has a name. */
function controlInside(node: MobileNode): MobileNode | undefined {
  const inside = [...node.children]
  for (const child of inside) inside.push(...child.children)
  const fields = inside.filter((child) => child.role === 'textbox')
  if (fields.length === 1) return inside.some((child) => child !== fields[0] && isNamed(child)) ? undefined : fields[0]
  const [only] = inside
  const isWhole = inside.length === 1 && only.role && String(only.bounds) === String(node.bounds)
  return isWhole && !node.clickable && !isNamed(only) ? only : undefined
}

const WEB_VIEW = 'android.webkit.WebView'
const holdsWebView = (node: MobileNode): boolean =>
  node.children.some((child) => child.nativeType === WEB_VIEW || holdsWebView(child))

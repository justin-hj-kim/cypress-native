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
  // Compose and React Native draw their own buttons as plain clickable views.
  if (node.clickable && /\.(View|ViewGroup|FrameLayout)$/.test(node.class)) return 'button'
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
export function toMobileTree(root: AndroidNode, hasKeyboard: boolean): MobileNode {
  const tree = toMobileNode(root)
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

const WEB_VIEW = 'android.webkit.WebView'
const holdsWebView = (node: MobileNode): boolean =>
  node.children.some((child) => child.nativeType === WEB_VIEW || holdsWebView(child))

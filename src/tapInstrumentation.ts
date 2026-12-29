import { diag, trace } from '@opentelemetry/api';
import { Dimensions, type GestureResponderEvent } from 'react-native';
import { COMPONENT, SCREEN_NAME } from './constants';
import { getCurrentView } from './trackNavigation';

/**
 * Tap capture for React Native.
 *
 * The native SDKs' tap instrumentation stays off under React Native: it also
 * emits Activity / ViewController screen views that would compete with the JS
 * route names, and could start before JS hands its session id to native. So
 * taps are captured here, from the touch events React Native already
 * dispatches, and emitted with the same span shape the native SDKs use, so the
 * heatmap and the session timeline read them the same way:
 *
 * - span name `tap`, `event.type=tap`, `component=ui`
 * - `x`/`y`/`pageX`/`pageY` and `viewport.width`/`viewport.height` in dp,
 *   the units the session replay uses
 * - `target_xpath` = `<screen>/<Component>#<testID>` for grouping
 * - `screen.name`, `target.class`, `target.accessibility_id`, `target.text`
 *
 * `target.text` is read only from `<Text>` children of the tapped element,
 * never from a text input's value, and not at all inside
 * `MiddlewareSanitizedView` or under an element whose `testID` or
 * `accessibilityLabel` contains `mw-no-capture`.
 */

/** Same slop the native SDKs use: a touch that moved further is a scroll or a swipe. */
const TAP_SLOP_DP = 10;
const MAX_ANCESTORS = 40;
const MAX_TEXT_NODES = 50;
const MAX_TEXT_LENGTH = 100;
const NO_CAPTURE_TOKEN = 'mw-no-capture';

/** Host components whose text is user input, or that mask their subtree. */
const PRIVATE_HOST_TYPES = new Set([
  'RCTSinglelineTextInputView',
  'RCTMultilineTextInputView',
  'AndroidTextInput',
  'RCTTextInput',
  'NativeSanitizedView',
]);

/** Host text components; their string children are the visible label. */
const TEXT_HOST_TYPES = new Set(['RCTText', 'RCTVirtualText', 'Text']);

/** Wrapper components that say nothing about what was tapped. */
const GENERIC_COMPONENT_NAMES = new Set([
  'View',
  'Text',
  'AnimatedComponent',
  'AnimatedComponentWrapper',
  'Animated(View)',
  'Animated(Text)',
  'ForwardRef',
  'Unknown',
]);

/** React Native internals renamed to the component the app actually uses. */
const PUBLIC_COMPONENT_NAMES: Record<string, string> = {
  InternalTextInput: 'TextInput',
};

interface Fiber {
  type?: any;
  elementType?: any;
  memoizedProps?: Record<string, any> | null;
  return?: Fiber | null;
  child?: Fiber | null;
  sibling?: Fiber | null;
}

interface TapTarget {
  componentName?: string;
  testId?: string;
  accessibilityLabel?: string;
  text?: string;
}

let enabled = true;
let touchStart: { x: number; y: number } | null = null;

export function setTapInstrumentationEnabled(value: boolean) {
  enabled = value;
  touchStart = null;
}

export function isTapInstrumentationEnabled() {
  return enabled;
}

export function handleTouchStart(event: GestureResponderEvent) {
  if (!enabled) {
    return;
  }
  const native = event?.nativeEvent;
  // A second finger makes it a gesture, not a tap.
  if (!native || (native.touches && native.touches.length > 1)) {
    touchStart = null;
    return;
  }
  touchStart = { x: native.pageX, y: native.pageY };
}

export function handleTouchCancel() {
  touchStart = null;
}

export function handleTouchEnd(event: GestureResponderEvent) {
  const start = touchStart;
  touchStart = null;
  if (!enabled || !start) {
    return;
  }
  try {
    const native = event.nativeEvent;
    if (
      Math.abs(native.pageX - start.x) > TAP_SLOP_DP ||
      Math.abs(native.pageY - start.y) > TAP_SLOP_DP
    ) {
      return;
    }
    emitTap(native.pageX, native.pageY, describeTarget(event));
  } catch (e: any) {
    // Telemetry must never break a touch.
    diag.debug(`MiddlewareRum: tap capture failed: ${e?.message ?? e}`);
  }
}

function emitTap(pageX: number, pageY: number, target: TapTarget) {
  const window = Dimensions.get('window');
  const route = getCurrentView();
  const screenName = route && route !== 'none' ? route : 'unknown';
  const targetClass = target.componentName ?? 'View';
  const id = target.testId ?? target.accessibilityLabel;

  const attributes: Record<string, string | number> = {
    [COMPONENT]: 'ui',
    'event.type': 'tap',
    'x': Math.round(pageX),
    'y': Math.round(pageY),
    'pageX': Math.round(pageX),
    'pageY': Math.round(pageY),
    'viewport.width': Math.round(window.width),
    'viewport.height': Math.round(window.height),
    'target_xpath': `${screenName}/${targetClass}${id ? `#${id}` : ''}`,
    [SCREEN_NAME]: screenName,
    'target.class': targetClass,
  };
  if (id) {
    attributes['target.accessibility_id'] = id;
  }
  if (target.text) {
    attributes['target.text'] = target.text;
  }

  trace.getTracer('ui').startSpan('tap', { attributes }).end();
}

/**
 * Walks the React fiber of the touched host view up to the element that
 * handles the press, and reads its name, testID, accessibility label and
 * visible text. `_targetInst` is React Native's own handle to that fiber on
 * touch events, in both renderers; when it's missing the tap is still
 * recorded, just without a target.
 */
export function describeTarget(event: GestureResponderEvent): TapTarget {
  const leaf: Fiber | undefined = (event as any)?._targetInst;
  if (!leaf) {
    return {};
  }

  // The element the user meant: nearest ancestor that handles a press.
  let pressable: Fiber | undefined;
  let privateSubtree = false;
  let fiber: Fiber | null | undefined = leaf;
  for (let depth = 0; fiber && depth < MAX_ANCESTORS; depth++) {
    const props = fiber.memoizedProps;
    if (isPrivate(fiber)) {
      privateSubtree = true;
    }
    if (!pressable && props && (props.onPress || props.onLongPress)) {
      pressable = fiber;
    }
    fiber = fiber.return;
  }
  const element = pressable ?? leaf;

  const target: TapTarget = {};
  // Name, testID and label from the element and its nearest ancestors,
  // stopping at the first one that has them.
  fiber = element;
  for (let depth = 0; fiber && depth < MAX_ANCESTORS; depth++) {
    const props = fiber.memoizedProps ?? {};
    if (!target.componentName) {
      const name = componentName(fiber);
      if (name) {
        target.componentName = name;
      }
    }
    if (!target.testId && typeof props.testID === 'string' && props.testID) {
      target.testId = props.testID;
    }
    if (
      !target.accessibilityLabel &&
      typeof props.accessibilityLabel === 'string' &&
      props.accessibilityLabel
    ) {
      target.accessibilityLabel = props.accessibilityLabel;
    }
    if (target.componentName && (target.testId || target.accessibilityLabel)) {
      break;
    }
    fiber = fiber.return;
  }

  if (!privateSubtree) {
    target.text = visibleText(element);
  }
  return target;
}

function isPrivate(fiber: Fiber): boolean {
  if (typeof fiber.type === 'string' && PRIVATE_HOST_TYPES.has(fiber.type)) {
    return true;
  }
  const props = fiber.memoizedProps;
  if (!props) {
    return false;
  }
  if (props.secureTextEntry) {
    return true;
  }
  return [props.testID, props.accessibilityLabel, props.nativeID].some(
    (v) => typeof v === 'string' && v.includes(NO_CAPTURE_TOKEN)
  );
}

function componentName(fiber: Fiber): string | undefined {
  const type = fiber.elementType ?? fiber.type;
  if (!type || typeof type === 'string') {
    return undefined;
  }
  const name: string | undefined =
    type.displayName ??
    type.name ??
    type.render?.displayName ??
    type.render?.name ??
    type.type?.displayName ??
    type.type?.name;
  if (!name || GENERIC_COMPONENT_NAMES.has(name)) {
    return undefined;
  }
  return PUBLIC_COMPONENT_NAMES[name] ?? name;
}

/** Concatenated `<Text>` strings below `root`, skipping private subtrees. */
function visibleText(root: Fiber): string | undefined {
  const parts: string[] = [];
  let visited = 0;
  const visit = (fiber: Fiber | null | undefined) => {
    while (fiber && visited < MAX_TEXT_NODES) {
      visited++;
      if (!isPrivate(fiber)) {
        if (typeof fiber.type === 'string' && TEXT_HOST_TYPES.has(fiber.type)) {
          const children = fiber.memoizedProps?.children;
          // `<Text>Hello {name}</Text>` passes an array; nested elements in it
          // are visited as child fibers instead.
          for (const child of Array.isArray(children) ? children : [children]) {
            if (typeof child === 'string' || typeof child === 'number') {
              parts.push(String(child));
            }
          }
        }
        visit(fiber.child);
      }
      fiber = fiber.sibling;
    }
  };
  // Only the element's own subtree, not its siblings.
  if (!isPrivate(root)) {
    visit(root.child);
  }
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    return undefined;
  }
  return text.length > MAX_TEXT_LENGTH ? text.slice(0, MAX_TEXT_LENGTH) : text;
}

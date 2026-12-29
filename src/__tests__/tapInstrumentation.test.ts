import { trace } from '@opentelemetry/api';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';

jest.mock('react-native', () => ({
  Dimensions: { get: () => ({ width: 393.4, height: 852 }) },
}));
jest.mock('../trackNavigation', () => ({ getCurrentView: () => 'Checkout' }));

import {
  handleTouchCancel,
  handleTouchEnd,
  handleTouchStart,
  setTapInstrumentationEnabled,
} from '../tapInstrumentation';

type Fiber = {
  type?: any;
  elementType?: any;
  memoizedProps?: Record<string, any>;
  return?: Fiber;
  child?: Fiber;
  sibling?: Fiber;
};

/** Builds a fiber tree from nested specs and returns it with parent and sibling links set. */
function fiber(
  type: any,
  props: Record<string, any> = {},
  children: Fiber[] = []
): Fiber {
  const node: Fiber = { type, elementType: type, memoizedProps: props };
  children.forEach((c, i) => {
    c.return = node;
    if (i === 0) node.child = c;
    if (i > 0) children[i - 1]!.sibling = c;
  });
  return node;
}

function Pressable() {}
function ProductCard() {}
function InternalTextInput() {}

const touch = (x: number, y: number, target?: Fiber, touches = 1) =>
  ({
    nativeEvent: {
      pageX: x,
      pageY: y,
      touches: Array.from({ length: touches }),
    },
    _targetInst: target,
  } as any);

function tap(target: Fiber | undefined, x = 100.6, y = 200.2) {
  handleTouchStart(touch(x, y, target));
  handleTouchEnd(touch(x + 3, y - 2, target));
}

describe('tap instrumentation', () => {
  const exporter = new InMemorySpanExporter();

  beforeAll(() => {
    const provider = new BasicTracerProvider();
    provider.addSpanProcessor(new SimpleSpanProcessor(exporter));
    trace.setGlobalTracerProvider(provider);
  });

  beforeEach(() => {
    exporter.reset();
    setTapInstrumentationEnabled(true);
  });

  it('records a tap with the native span shape', () => {
    // <ProductCard testID="product_1"><Pressable onPress><View><Text>Watch</Text>
    const label = fiber('RCTText', { children: 'Watch' });
    const view = fiber('RCTView', {}, [label]);
    const pressable = fiber(Pressable, { onPress: () => {} }, [view]);
    fiber(ProductCard, { testID: 'product_1' }, [pressable]);

    tap(label);

    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    const span = spans[0]!;
    expect(span.name).toBe('tap');
    expect(span.attributes).toEqual({
      'component': 'ui',
      'event.type': 'tap',
      // Where the finger lifted (100.6 + 3, 200.2 - 2), like native touch-up.
      'x': 104,
      'y': 198,
      'pageX': 104,
      'pageY': 198,
      'viewport.width': 393,
      'viewport.height': 852,
      'target_xpath': 'Checkout/Pressable#product_1',
      'screen.name': 'Checkout',
      'target.class': 'Pressable',
      'target.accessibility_id': 'product_1',
      'target.text': 'Watch',
    });
  });

  it('joins mixed and nested text', () => {
    const inner = fiber('RCTVirtualText', { children: 'Cart' });
    const label = fiber('RCTText', { children: ['Go to ', 2, ' items'] }, [
      inner,
    ]);
    const pressable = fiber(Pressable, { onPress: () => {} }, [label]);

    tap(label);
    expect(pressable).toBeDefined();
    expect(exporter.getFinishedSpans()[0]!.attributes['target.text']).toBe(
      'Go to 2 items Cart'
    );
  });

  it('never reads text inputs', () => {
    const input = fiber('RCTSinglelineTextInputView', {
      value: '4432 8015 6152 0454',
      children: '4432 8015 6152 0454',
    });
    fiber(InternalTextInput, { onPress: () => {}, testID: 'card_input' }, [
      input,
    ]);

    tap(input);

    const attrs = exporter.getFinishedSpans()[0]!.attributes;
    expect(attrs['target.text']).toBeUndefined();
    expect(JSON.stringify(attrs)).not.toContain('4432');
    expect(attrs['target.accessibility_id']).toBe('card_input');
    expect(attrs.target_xpath).toBe('Checkout/TextInput#card_input');
  });

  it('reads no text inside sanitized views or mw-no-capture elements', () => {
    const secret = fiber('RCTText', { children: 'Jane Doe' });
    fiber(Pressable, { onPress: () => {} }, [
      fiber('NativeSanitizedView', {}, [secret]),
    ]);
    tap(secret);

    const secret2 = fiber('RCTText', { children: 'jane@example.com' });
    fiber(Pressable, { onPress: () => {}, testID: 'email mw-no-capture' }, [
      secret2,
    ]);
    tap(secret2);

    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(2);
    for (const span of spans) {
      expect(span.attributes['target.text']).toBeUndefined();
    }
  });

  it('ignores touches that moved like a scroll', () => {
    handleTouchStart(touch(100, 100));
    handleTouchEnd(touch(100, 160));
    expect(exporter.getFinishedSpans()).toHaveLength(0);
  });

  it('ignores multi-touch, cancelled touches and end without start', () => {
    handleTouchStart(touch(100, 100, undefined, 2));
    handleTouchEnd(touch(100, 100));
    handleTouchStart(touch(100, 100));
    handleTouchCancel();
    handleTouchEnd(touch(100, 100));
    handleTouchEnd(touch(100, 100));
    expect(exporter.getFinishedSpans()).toHaveLength(0);
  });

  it('still records a tap without a fiber', () => {
    tap(undefined);
    const attrs = exporter.getFinishedSpans()[0]!.attributes;
    expect(attrs.target_xpath).toBe('Checkout/View');
    expect(attrs['target.class']).toBe('View');
  });

  it('records nothing when turned off', () => {
    setTapInstrumentationEnabled(false);
    tap(undefined);
    expect(exporter.getFinishedSpans()).toHaveLength(0);
  });

  it('never throws into the touch handler', () => {
    const broken = {
      get memoizedProps(): any {
        throw new Error('boom');
      },
    } as any;
    expect(() => tap(broken)).not.toThrow();
  });
});

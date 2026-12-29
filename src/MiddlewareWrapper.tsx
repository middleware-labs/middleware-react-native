import {
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
  type ViewProps,
} from 'react-native';
import { MiddlewareRum, type ReactNativeConfiguration } from './middlewareRum';

import React, { useEffect, type PropsWithChildren } from 'react';
import { LINKING_ERROR } from './native';
import { diag } from '@opentelemetry/api';
import {
  handleTouchCancel,
  handleTouchEnd,
  handleTouchStart,
  setTapInstrumentationEnabled,
} from './tapInstrumentation';

type Props = PropsWithChildren<{
  configuration: ReactNativeConfiguration;
}>;

let isInitialized = false;

export const MiddlewareWrapper: React.FC<Props> = ({
  children,
  configuration,
}) => {
  useEffect(() => {
    MiddlewareRum.finishAppStart();
  }, []);

  if (!isInitialized) {
    // Flip the flag first: if init throws, React re-renders and we must not
    // retry initialization on every render.
    isInitialized = true;
    setTapInstrumentationEnabled(configuration.tapInstrumentation !== false);
    try {
      MiddlewareRum.init(configuration);
    } catch (e: any) {
      // RUM must never take the host app's tree down with it.
      diag.error(`MiddlewareRum: init failed: ${e?.message ?? e}`);
    }
  }

  if (configuration.tapInstrumentation === false) {
    return <>{children}</>;
  }

  return (
    <View style={styles.root} {...tapCaptureProps}>
      {children}
    </View>
  );
};

/**
 * Capture-phase touch handlers see every touch in the app without becoming
 * the responder, so presses, scrolls and gestures behave exactly as before.
 * React Native dispatches them to every View, but its `ViewProps` type does
 * not declare them.
 */
const tapCaptureProps = {
  onTouchStartCapture: handleTouchStart,
  onTouchEndCapture: handleTouchEnd,
  onTouchCancelCapture: handleTouchCancel,
} as Partial<ViewProps>;

const styles = StyleSheet.create({
  root: { flex: 1 },
});

/**
 * Resolving the sanitized-view manager is best-effort: under the New
 * Architecture (bridgeless) `getViewManagerConfig` can log and return null,
 * or throw, for a legacy view manager. Either way the app must still boot —
 * only rendering `MiddlewareSanitizedView` should surface the problem.
 */
function resolveSanitizedView(): React.ComponentType<ViewProps> {
  try {
    if (UIManager.getViewManagerConfig('NativeSanitizedView') != null) {
      return requireNativeComponent<ViewProps>('NativeSanitizedView');
    }
  } catch (e: any) {
    diag.debug(
      `MiddlewareRum: NativeSanitizedView lookup failed: ${e?.message ?? e}`
    );
  }
  return () => {
    throw new Error('NativeSanitizedView; ' + LINKING_ERROR);
  };
}

const NativeSanitizedView = resolveSanitizedView();

export const MiddlewareSanitizedView = NativeSanitizedView;

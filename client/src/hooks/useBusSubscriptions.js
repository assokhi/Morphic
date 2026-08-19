/**
 * Bridge between the EventBus and React state.
 *
 * Every hook in this folder needs the same lifecycle: subscribe to a set of
 * topics on mount, unsubscribe on unmount. Doing that by hand in five hooks is
 * how listener leaks appear, so it is written once here.
 */

import { useEffect, useRef } from 'react';
import eventBus from '../core/eventBus';

/**
 * @typedef {[topic: string, handler: (payload: any) => void]} BusRoute
 */

/**
 * Subscribe to bus topics for the lifetime of the component.
 *
 * The route factory is captured on first render and never re-invoked, so
 * subscriptions are established exactly once. Handlers must therefore only
 * close over stable references — React state setters, refs, or module
 * singletons — and use the functional form of `setState`.
 *
 * @param {() => BusRoute[]} createRoutes Builds the topic/handler pairs.
 * @returns {void}
 */
export function useBusSubscriptions(createRoutes) {
  const createRoutesRef = useRef(createRoutes);

  useEffect(() => {
    const unsubs = createRoutesRef.current().map(([topic, handler]) => eventBus.on(topic, handler));
    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, []);
}

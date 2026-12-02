import { useEffect, useRef } from "react";

/**
 * Listens for a Web Awesome event (wa-show, wa-hide, wa-after-hide…) on an
 * element held in state via a callback ref:
 *
 *   const [dialog, setDialog] = useState<HTMLElement | null>(null);
 *   useWaEvent(dialog, "wa-hide", (e) => { if (e.target === dialog) onClose(); });
 *   <wa-dialog ref={setDialog}>
 *
 * The handler may change every render; the listener is attached once per
 * element and event name.
 */
export function useWaEvent<E extends Event = CustomEvent>(
  element: EventTarget | null,
  type: `wa-${string}`,
  handler: (event: E) => void,
): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    if (!element) return;
    const listener = (event: Event) => handlerRef.current(event as E);
    element.addEventListener(type, listener);
    return () => element.removeEventListener(type, listener);
  }, [element, type]);
}

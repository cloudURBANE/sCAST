import * as React from "react";

type FocusScopeHandler = ((event: Event) => void) | undefined;

/**
 * Radix hands focus back to a dialog's own trigger when it closes. Dialogs here
 * are mostly opened from state with no trigger, which leaves focus at the top of
 * the page. Remember what was focused on open and go back to it on close.
 */
export function useReturnFocus(onOpenAutoFocus: FocusScopeHandler, onCloseAutoFocus: FocusScopeHandler) {
  const openerRef = React.useRef<HTMLElement | null>(null);

  return {
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      const opener = openerRef.current;
      openerRef.current = null;
      if (event.defaultPrevented || !opener?.isConnected) return;
      event.preventDefault();
      opener.focus({ preventScroll: true });
    },
  };
}

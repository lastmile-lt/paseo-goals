import { Platform } from "react-native";

// This plugin typechecks without the DOM library; declare only what this module uses.
interface KeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
}
declare const window: {
  addEventListener(type: string, listener: (event: KeyEventLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: KeyEventLike) => void, capture?: boolean): void;
  navigator: { platform?: string; userAgent: string };
};

/** Calls back when the app's window gets the focus back. Desktop and browser only. */
export function subscribeWindowFocus(listener: () => void): () => void {
  if (Platform.OS !== "web" || typeof window === "undefined") return () => {};
  window.addEventListener("focus", listener);
  return () => window.removeEventListener("focus", listener);
}

/** Whether the shortcut modifier (Cmd on macOS, Ctrl elsewhere) is held. Desktop and browser only. */
export function subscribeModifierHeld(listener: (held: boolean) => void): () => void {
  if (Platform.OS !== "web" || typeof window === "undefined") return () => {};
  const mac = /Mac|iPhone|iPad/.test(window.navigator.platform ?? window.navigator.userAgent);
  const read = (event: KeyEventLike) => listener(mac ? event.metaKey : event.ctrlKey);
  const release = () => listener(false);
  window.addEventListener("keydown", read, true);
  window.addEventListener("keyup", read, true);
  window.addEventListener("blur", release as (event: KeyEventLike) => void);
  return () => {
    window.removeEventListener("keydown", read, true);
    window.removeEventListener("keyup", read, true);
    window.removeEventListener("blur", release as (event: KeyEventLike) => void);
  };
}

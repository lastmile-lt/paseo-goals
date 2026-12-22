import { Platform } from "react-native";

// Desktop and browser only: whether the shortcut modifier (Cmd on macOS, Ctrl elsewhere) is held.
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

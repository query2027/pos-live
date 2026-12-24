import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

export function openShareQr(v = true) {
  open = v;
  listeners.forEach((l) => l());
}

export const useShareQrOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => open,
    () => false,
  );

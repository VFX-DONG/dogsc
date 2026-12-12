import { useSyncExternalStore } from "react";
import { stylePackRevision, subscribeStylePacks } from "./registry";

export function useStylePackRevision() {
  return useSyncExternalStore(subscribeStylePacks, stylePackRevision, stylePackRevision);
}

import { useSyncExternalStore } from "react";
import { language, subscribeLanguage } from "./index";

/** Subscribe a root component so the whole tree re-renders in the new language. */
export default function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, language, language);
}

/** The material grid is a permanent listbox. Only transient pickers, text
 * entry and dialogs own Space while the editor is active. */
export function handlePlaybackSpace(event: KeyboardEvent, toggle: () => void) {
  if (
    (event.code !== "Space" && event.key !== " ") ||
    event.isComposing ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  const target = event.target as HTMLElement | null;
  if (
    target?.isContentEditable ||
    target?.closest?.(
      "input:not([type=range]),textarea,select,[role=textbox],[role=combobox],[role=dialog],[role=alertdialog],[role=menu],[role=menubar],[role=listbox]:not(.material-library-list)",
    )
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) toggle();
}

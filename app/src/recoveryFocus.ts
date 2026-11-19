// Focus for the recovery button (shared by the screens that write): it takes focus once, when a recovery first appears and the screen
// is idle, never on a remount or after an unrelated write. Plain TypeScript, no Svelte.
export function recoveryFocus(initial: string | null): (recovery: string | null, button: HTMLElement | undefined, busy: boolean) => void {
  let done = initial;
  return (recovery, button, busy) => {
    if (recovery !== "uncertain" && recovery !== "refresh") {
      done = recovery;
      return;
    }
    if (!button || busy || done === recovery) return;
    // Behind an open sheet the button is inert: the sheet's own recovery button takes the focus.
    const modal = document.querySelector('[role="dialog"], dialog[open]');
    if (modal && !modal.contains(button)) return;
    button.focus();
    done = recovery;
  };
}

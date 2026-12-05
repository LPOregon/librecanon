const controls = document.querySelector<HTMLElement>(".toggles");
const announcement = document.querySelector<HTMLElement>("#demo-status");
const states = document.querySelectorAll<HTMLElement>("[data-state]");
let mask = Number(document.querySelector<HTMLElement>("[data-state]:not([hidden])")?.dataset.state);

if (controls && announcement) {
  for (const button of controls.querySelectorAll<HTMLButtonElement>("[data-toggle]")) {
    const bit = Number(button.dataset.toggle);
    button.addEventListener("click", () => {
      mask ^= bit;
      button.setAttribute("aria-pressed", String(Boolean(mask & bit)));
      for (const state of states) {
        state.hidden = Number(state.dataset.state) !== mask;
        if (!state.hidden) announcement.textContent = state.querySelector(".demo-summary")?.textContent ?? "";
      }
    });
  }
  controls.hidden = false;
}

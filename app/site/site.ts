for (const panel of document.querySelectorAll(".app-preview")) {
  const controls = panel.querySelector<HTMLElement>(".toggles");
  const announcement = panel.querySelector<HTMLElement>("#demo-status");
  const states = panel.querySelectorAll<HTMLElement>("[data-state]");
  let mask = Number(panel.querySelector<HTMLElement>("[data-state]:not([hidden])")?.dataset.state);

  if (!controls) continue;
  for (const button of controls.querySelectorAll<HTMLButtonElement>("[data-toggle]")) {
    const bit = Number(button.dataset.toggle);
    button.addEventListener("click", () => {
      mask ^= bit;
      button.setAttribute("aria-pressed", String(Boolean(mask & bit)));
      for (const state of states) {
        state.hidden = Number(state.dataset.state) !== mask;
        if (announcement && !state.hidden) announcement.textContent = state.querySelector(".demo-summary")?.textContent ?? "";
      }
    });
  }
  controls.hidden = false;
}

export function markPending(button, pending) {
  button.dataset.pending = String(pending);
  button.setAttribute("aria-busy", String(pending));
}

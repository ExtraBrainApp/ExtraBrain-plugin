let highlighted, timer;
export function clearGuideTarget() {
  clearTimeout(timer);
  highlighted?.removeAttribute("data-guide-target");
  highlighted = null;
}
export function revealGuideTarget(target) {
  if (!target?.isConnected) return;
  clearGuideTarget();
  highlighted = target;
  target.dataset.guideTarget = "";
  if (!target.hasAttribute("data-guide-focus")) {
    target.dataset.guideFocus = "";
    target.addEventListener("blur", () => target.removeAttribute("data-guide-focus"), { once: true });
  }
  if (!target.matches("button,summary,a[href],[tabindex]")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
  timer = setTimeout(clearGuideTarget, target.matches("summary") ? 2000 : 4200);
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

const threshold = 0.5;

// Re-arm on tab visibility changes so a hidden tab cannot advance a local cap.
export function observeVisibleCard(
  element: Element,
  document: Document,
  Observer: typeof IntersectionObserver,
  onSeen: () => void
): () => void {
  let current: IntersectionObserver | undefined;
  let stopped = false;

  function stopObserving() {
    current?.unobserve(element);
    current = undefined;
  }

  function stop() {
    stopped = true;
    stopObserving();
    document.removeEventListener("visibilitychange", update);
  }

  function update() {
    stopObserving();
    if (stopped || document.visibilityState !== "visible") {
      return;
    }
    const observer = new Observer(
      entries => {
        if (
          current === observer &&
          document.visibilityState === "visible" &&
          entries.some(
            entry =>
              entry.isIntersecting && entry.intersectionRatio >= threshold
          )
        ) {
          stop();
          onSeen();
        }
      },
      { threshold }
    );
    current = observer;
    observer.observe(element);
  }

  document.addEventListener("visibilitychange", update);
  update();
  return stop;
}

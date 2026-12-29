/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

const COLLECT_RESULTS_AFTER_MS = 10000;

const OBSERVED_TOPICS = [
  "sessionstore-restoring-on-startup",
  "sessionstore-initiating-manual-restore",
];

// Topics we listen to while a restore is in progress, to know when it has
// settled.
const COMPLETION_TOPICS = [
  "sessionstore-single-window-restored",
  "sessionstore-windows-restored",
];

class _StartupPerformance {
  /**
   * Once we have finished restoring initial tabs, we broadcast on this topic.
   */
  RESTORED_TOPIC = "sessionstore-finished-restoring-initial-tabs";

  // Latest instant at which we have finished restoring a tab (DOM event "SSTabRestored")
  #latestRestoredTimeStamp: number | null = null;

  // A promise resolved once we have finished restoring all the startup tabs.
  #promiseFinished: Promise<void> | null = null;

  // Function `resolve()` for `#promiseFinished`.
  #resolveFinished: (() => void) | null = null;

  // A timer
  #deadlineTimer: ReturnType<typeof lazy.setTimeout> | null = null;

  // `true` once the timer has fired
  #hasFired = false;

  // `true` once we are restored
  #isRestored = false;

  init() {
    for (let topic of OBSERVED_TOPICS) {
      Services.obs.addObserver(this, topic);
    }
  }

  /**
   * Return the timestamp at which we finished restoring the latest tab.
   *
   * This information is not really interesting until we have finished restoring
   * tabs.
   */
  get latestRestoredTimeStamp() {
    return this.#latestRestoredTimeStamp;
  }

  /**
   * `true` once we have finished restoring startup tabs.
   */
  get isRestored() {
    return this.#isRestored;
  }

  // Called when restoration starts.
  // Record the start timestamp, setup the timer and `this.#promiseFinished`.
  // Behavior is unspecified if there was already an ongoing measure.
  #onRestorationStarts() {
    ChromeUtils.addProfilerMarker("_onRestorationStarts");
    this.#latestRestoredTimeStamp = Date.now();

    // While we may restore several sessions in a single run of the browser,
    // that's a very unusual case, and not really worth measuring, so let's
    // stop listening for further restorations.

    for (let topic of OBSERVED_TOPICS) {
      Services.obs.removeObserver(this, topic);
    }

    for (let topic of COMPLETION_TOPICS) {
      Services.obs.addObserver(this, topic);
    }
    this.#promiseFinished = new Promise<void>(resolve => {
      this.#resolveFinished = resolve;
    });
    this.#promiseFinished.then(() => {
      try {
        this.#isRestored = true;
        Services.obs.notifyObservers(null, this.RESTORED_TOPIC);
      } catch (ex) {
        console.error("StartupPerformance: error after resolving promise", ex);
      }
    });
  }

  /**
   * Finish the measurement and stop listening. Safe to call more than once,
   * and the only place the completion observers are removed.
   */
  #finish() {
    if (this.#hasFired) {
      return;
    }
    this.#hasFired = true;
    if (this.#deadlineTimer) {
      lazy.clearTimeout(this.#deadlineTimer);
      this.#deadlineTimer = null;
    }
    for (let topic of COMPLETION_TOPICS) {
      Services.obs.removeObserver(this, topic);
    }
    let resolve = this.#resolveFinished;
    this.#resolveFinished = null;
    try {
      resolve();
    } catch (ex) {
      console.error("StartupPerformance: Error resolving the measure", ex);
    }
  }

  #startTimer() {
    if (this.#hasFired) {
      return;
    }
    if (this.#deadlineTimer) {
      lazy.clearTimeout(this.#deadlineTimer);
    }
    this.#deadlineTimer = lazy.setTimeout(() => {
      this.#finish();
    }, COLLECT_RESULTS_AFTER_MS);
  }

  observe(subject: nsISupports, topic: string) {
    try {
      switch (topic) {
        case "sessionstore-restoring-on-startup":
        case "sessionstore-initiating-manual-restore":
          this.#onRestorationStarts();
          break;
        case "sessionstore-windows-restored":
          // Restoring finished without a single window being restored, so no
          // tabs are coming and the deadline timer was never started.
          if (this.#deadlineTimer === null) {
            this.#finish();
          }
          break;
        case "sessionstore-single-window-restored":
          {
            // Session Restore has just opened a window with (initially empty) tabs.
            // Some of these tabs will be restored eagerly, while others will be
            // restored on demand. The process becomes usable only when all windows
            // have finished restored their eager tabs.
            //
            // While it would be possible to track the restoration of each tab
            // from within SessionRestore to determine exactly when the process
            // becomes usable, experience shows that this is too invasive. Rather,
            // we employ the following heuristic:
            // - we maintain a timer of `COLLECT_RESULTS_AFTER_MS` that we expect
            //   will be triggered only once all tabs have been restored;
            // - whenever we restore a new window (hence a bunch of eager tabs),
            //   we postpone the timer to ensure that the new eager tabs have
            //   `COLLECT_RESULTS_AFTER_MS` to be restored;
            // - whenever a tab is restored, we update
            //   `this.#latestRestoredTimeStamp`;
            // - after `COLLECT_RESULTS_AFTER_MS`, we collect the final version
            //   of `this.#latestRestoredTimeStamp`, and use it to determine the
            //   entire duration of the collection.
            //
            // Note that this heuristic may be inaccurate if a user clicks
            // immediately on a restore-on-demand tab before the end of
            // `COLLECT_RESULTS_AFTER_MS`. We assume that this will not
            // affect too much the results.
            //
            // Reset the delay, to give the tabs a little (more) time to restore.
            this.#startTimer();

            // Observe the restoration of all tabs. We assume that all tabs of this
            // window will have been restored before `COLLECT_RESULTS_AFTER_MS`.
            // The last call to `observer` will let us determine how long it took
            // to reach that point.
            let win = subject as nsISupports & {
              gBrowser: { tabContainer: EventTarget };
            };

            let observer = () => {
              ChromeUtils.addProfilerMarker("SSTabRestored");
              this.#latestRestoredTimeStamp = Date.now();
            };
            win.gBrowser.tabContainer.addEventListener(
              "SSTabRestored",
              observer
            );

            // Once we have finished collecting the results, clean up the observers.
            this.#promiseFinished.then(() => {
              if (!win.gBrowser.tabContainer) {
                // May be undefined during shutdown and/or some tests.
                return;
              }
              win.gBrowser.tabContainer.removeEventListener(
                "SSTabRestored",
                observer
              );
            });
          }
          break;
        default:
          throw new Error(`Unexpected topic ${topic}`);
      }
    } catch (ex) {
      console.error("StartupPerformance error", ex, (ex as Error).stack);
      throw ex;
    }
  }
}

export const StartupPerformance = new _StartupPerformance();

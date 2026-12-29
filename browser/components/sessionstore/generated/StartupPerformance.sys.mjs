/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
const lazy = XPCOMUtils.declareLazy({
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs"
});
const COLLECT_RESULTS_AFTER_MS = 10000;
const OBSERVED_TOPICS = ["sessionstore-restoring-on-startup", "sessionstore-initiating-manual-restore"];

// Topics we listen to while a restore is in progress, to know when it has
// settled.
const COMPLETION_TOPICS = ["sessionstore-single-window-restored", "sessionstore-windows-restored"];
class _StartupPerformance {
  /**
   * Once we have finished restoring initial tabs, we broadcast on this topic.
   */
  RESTORED_TOPIC = "sessionstore-finished-restoring-initial-tabs";

  // Latest instant at which we have finished restoring a tab (DOM event "SSTabRestored")
  #latestRestoredTimeStamp = null;

  // A promise resolved once we have finished restoring all the startup tabs.
  #promiseFinished = null;

  // Function `resolve()` for `#promiseFinished`.
  #resolveFinished = null;

  // A timer
  #deadlineTimer = null;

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
    this.#promiseFinished = new Promise(resolve => {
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
  observe(subject, topic) {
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
            let win = subject;
            let observer = () => {
              ChromeUtils.addProfilerMarker("SSTabRestored");
              this.#latestRestoredTimeStamp = Date.now();
            };
            win.gBrowser.tabContainer.addEventListener("SSTabRestored", observer);

            // Once we have finished collecting the results, clean up the observers.
            this.#promiseFinished.then(() => {
              if (!win.gBrowser.tabContainer) {
                // May be undefined during shutdown and/or some tests.
                return;
              }
              win.gBrowser.tabContainer.removeEventListener("SSTabRestored", observer);
            });
          }
          break;
        default:
          throw new Error(`Unexpected topic ${topic}`);
      }
    } catch (ex) {
      console.error("StartupPerformance error", ex, ex.stack);
      throw ex;
    }
  }
}
export const StartupPerformance = new _StartupPerformance();
// TypeScript source SHA-256: ce8cf360a1aa975c9018e420b3a0f9c067bcc17b35a3ee268c6c509509cff287
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJuYW1lcyI6WyJYUENPTVV0aWxzIiwibGF6eSIsImRlY2xhcmVMYXp5IiwiY2xlYXJUaW1lb3V0Iiwic2V0VGltZW91dCIsIkNPTExFQ1RfUkVTVUxUU19BRlRFUl9NUyIsIk9CU0VSVkVEX1RPUElDUyIsIkNPTVBMRVRJT05fVE9QSUNTIiwiX1N0YXJ0dXBQZXJmb3JtYW5jZSIsIlJFU1RPUkVEX1RPUElDIiwibGF0ZXN0UmVzdG9yZWRUaW1lU3RhbXAiLCJwcm9taXNlRmluaXNoZWQiLCJyZXNvbHZlRmluaXNoZWQiLCJkZWFkbGluZVRpbWVyIiwiaGFzRmlyZWQiLCJpc1Jlc3RvcmVkIiwiaW5pdCIsInRvcGljIiwiU2VydmljZXMiLCJvYnMiLCJhZGRPYnNlcnZlciIsIm9uUmVzdG9yYXRpb25TdGFydHMiLCIjb25SZXN0b3JhdGlvblN0YXJ0cyIsIkNocm9tZVV0aWxzIiwiYWRkUHJvZmlsZXJNYXJrZXIiLCJEYXRlIiwibm93IiwicmVtb3ZlT2JzZXJ2ZXIiLCJQcm9taXNlIiwicmVzb2x2ZSIsInRoZW4iLCJub3RpZnlPYnNlcnZlcnMiLCJleCIsImNvbnNvbGUiLCJlcnJvciIsImZpbmlzaCIsIiNmaW5pc2giLCJzdGFydFRpbWVyIiwiI3N0YXJ0VGltZXIiLCJvYnNlcnZlIiwic3ViamVjdCIsIndpbiIsIm9ic2VydmVyIiwiZ0Jyb3dzZXIiLCJ0YWJDb250YWluZXIiLCJhZGRFdmVudExpc3RlbmVyIiwicmVtb3ZlRXZlbnRMaXN0ZW5lciIsIkVycm9yIiwic3RhY2siLCJTdGFydHVwUGVyZm9ybWFuY2UiXSwic291cmNlcyI6WyJicm93c2VyL2NvbXBvbmVudHMvc2Vzc2lvbnN0b3JlL1N0YXJ0dXBQZXJmb3JtYW5jZS5zeXMudHMiXSwic291cmNlc0NvbnRlbnQiOlsiLyogVGhpcyBTb3VyY2UgQ29kZSBGb3JtIGlzIHN1YmplY3QgdG8gdGhlIHRlcm1zIG9mIHRoZSBNb3ppbGxhIFB1YmxpY1xuICogTGljZW5zZSwgdi4gMi4wLiBJZiBhIGNvcHkgb2YgdGhlIE1QTCB3YXMgbm90IGRpc3RyaWJ1dGVkIHdpdGggdGhpcyBmaWxlLFxuICogWW91IGNhbiBvYnRhaW4gb25lIGF0IGh0dHA6Ly9tb3ppbGxhLm9yZy9NUEwvMi4wLy4gKi9cblxuaW1wb3J0IHsgWFBDT01VdGlscyB9IGZyb20gXCJyZXNvdXJjZTovL2dyZS9tb2R1bGVzL1hQQ09NVXRpbHMuc3lzLm1qc1wiO1xuXG5jb25zdCBsYXp5ID0gWFBDT01VdGlscy5kZWNsYXJlTGF6eSh7XG4gIGNsZWFyVGltZW91dDogXCJyZXNvdXJjZTovL2dyZS9tb2R1bGVzL1RpbWVyLnN5cy5tanNcIixcbiAgc2V0VGltZW91dDogXCJyZXNvdXJjZTovL2dyZS9tb2R1bGVzL1RpbWVyLnN5cy5tanNcIixcbn0pO1xuXG5jb25zdCBDT0xMRUNUX1JFU1VMVFNfQUZURVJfTVMgPSAxMDAwMDtcblxuY29uc3QgT0JTRVJWRURfVE9QSUNTID0gW1xuICBcInNlc3Npb25zdG9yZS1yZXN0b3Jpbmctb24tc3RhcnR1cFwiLFxuICBcInNlc3Npb25zdG9yZS1pbml0aWF0aW5nLW1hbnVhbC1yZXN0b3JlXCIsXG5dO1xuXG4vLyBUb3BpY3Mgd2UgbGlzdGVuIHRvIHdoaWxlIGEgcmVzdG9yZSBpcyBpbiBwcm9ncmVzcywgdG8ga25vdyB3aGVuIGl0IGhhc1xuLy8gc2V0dGxlZC5cbmNvbnN0IENPTVBMRVRJT05fVE9QSUNTID0gW1xuICBcInNlc3Npb25zdG9yZS1zaW5nbGUtd2luZG93LXJlc3RvcmVkXCIsXG4gIFwic2Vzc2lvbnN0b3JlLXdpbmRvd3MtcmVzdG9yZWRcIixcbl07XG5cbmNsYXNzIF9TdGFydHVwUGVyZm9ybWFuY2Uge1xuICAvKipcbiAgICogT25jZSB3ZSBoYXZlIGZpbmlzaGVkIHJlc3RvcmluZyBpbml0aWFsIHRhYnMsIHdlIGJyb2FkY2FzdCBvbiB0aGlzIHRvcGljLlxuICAgKi9cbiAgUkVTVE9SRURfVE9QSUMgPSBcInNlc3Npb25zdG9yZS1maW5pc2hlZC1yZXN0b3JpbmctaW5pdGlhbC10YWJzXCI7XG5cbiAgLy8gTGF0ZXN0IGluc3RhbnQgYXQgd2hpY2ggd2UgaGF2ZSBmaW5pc2hlZCByZXN0b3JpbmcgYSB0YWIgKERPTSBldmVudCBcIlNTVGFiUmVzdG9yZWRcIilcbiAgI2xhdGVzdFJlc3RvcmVkVGltZVN0YW1wOiBudW1iZXIgfCBudWxsID0gbnVsbDtcblxuICAvLyBBIHByb21pc2UgcmVzb2x2ZWQgb25jZSB3ZSBoYXZlIGZpbmlzaGVkIHJlc3RvcmluZyBhbGwgdGhlIHN0YXJ0dXAgdGFicy5cbiAgI3Byb21pc2VGaW5pc2hlZDogUHJvbWlzZTx2b2lkPiB8IG51bGwgPSBudWxsO1xuXG4gIC8vIEZ1bmN0aW9uIGByZXNvbHZlKClgIGZvciBgI3Byb21pc2VGaW5pc2hlZGAuXG4gICNyZXNvbHZlRmluaXNoZWQ6ICgoKSA9PiB2b2lkKSB8IG51bGwgPSBudWxsO1xuXG4gIC8vIEEgdGltZXJcbiAgI2RlYWRsaW5lVGltZXI6IFJldHVyblR5cGU8dHlwZW9mIGxhenkuc2V0VGltZW91dD4gfCBudWxsID0gbnVsbDtcblxuICAvLyBgdHJ1ZWAgb25jZSB0aGUgdGltZXIgaGFzIGZpcmVkXG4gICNoYXNGaXJlZCA9IGZhbHNlO1xuXG4gIC8vIGB0cnVlYCBvbmNlIHdlIGFyZSByZXN0b3JlZFxuICAjaXNSZXN0b3JlZCA9IGZhbHNlO1xuXG4gIGluaXQoKSB7XG4gICAgZm9yIChsZXQgdG9waWMgb2YgT0JTRVJWRURfVE9QSUNTKSB7XG4gICAgICBTZXJ2aWNlcy5vYnMuYWRkT2JzZXJ2ZXIodGhpcywgdG9waWMpO1xuICAgIH1cbiAgfVxuXG4gIC8qKlxuICAgKiBSZXR1cm4gdGhlIHRpbWVzdGFtcCBhdCB3aGljaCB3ZSBmaW5pc2hlZCByZXN0b3JpbmcgdGhlIGxhdGVzdCB0YWIuXG4gICAqXG4gICAqIFRoaXMgaW5mb3JtYXRpb24gaXMgbm90IHJlYWxseSBpbnRlcmVzdGluZyB1bnRpbCB3ZSBoYXZlIGZpbmlzaGVkIHJlc3RvcmluZ1xuICAgKiB0YWJzLlxuICAgKi9cbiAgZ2V0IGxhdGVzdFJlc3RvcmVkVGltZVN0YW1wKCkge1xuICAgIHJldHVybiB0aGlzLiNsYXRlc3RSZXN0b3JlZFRpbWVTdGFtcDtcbiAgfVxuXG4gIC8qKlxuICAgKiBgdHJ1ZWAgb25jZSB3ZSBoYXZlIGZpbmlzaGVkIHJlc3RvcmluZyBzdGFydHVwIHRhYnMuXG4gICAqL1xuICBnZXQgaXNSZXN0b3JlZCgpIHtcbiAgICByZXR1cm4gdGhpcy4jaXNSZXN0b3JlZDtcbiAgfVxuXG4gIC8vIENhbGxlZCB3aGVuIHJlc3RvcmF0aW9uIHN0YXJ0cy5cbiAgLy8gUmVjb3JkIHRoZSBzdGFydCB0aW1lc3RhbXAsIHNldHVwIHRoZSB0aW1lciBhbmQgYHRoaXMuI3Byb21pc2VGaW5pc2hlZGAuXG4gIC8vIEJlaGF2aW9yIGlzIHVuc3BlY2lmaWVkIGlmIHRoZXJlIHdhcyBhbHJlYWR5IGFuIG9uZ29pbmcgbWVhc3VyZS5cbiAgI29uUmVzdG9yYXRpb25TdGFydHMoKSB7XG4gICAgQ2hyb21lVXRpbHMuYWRkUHJvZmlsZXJNYXJrZXIoXCJfb25SZXN0b3JhdGlvblN0YXJ0c1wiKTtcbiAgICB0aGlzLiNsYXRlc3RSZXN0b3JlZFRpbWVTdGFtcCA9IERhdGUubm93KCk7XG5cbiAgICAvLyBXaGlsZSB3ZSBtYXkgcmVzdG9yZSBzZXZlcmFsIHNlc3Npb25zIGluIGEgc2luZ2xlIHJ1biBvZiB0aGUgYnJvd3NlcixcbiAgICAvLyB0aGF0J3MgYSB2ZXJ5IHVudXN1YWwgY2FzZSwgYW5kIG5vdCByZWFsbHkgd29ydGggbWVhc3VyaW5nLCBzbyBsZXQnc1xuICAgIC8vIHN0b3AgbGlzdGVuaW5nIGZvciBmdXJ0aGVyIHJlc3RvcmF0aW9ucy5cblxuICAgIGZvciAobGV0IHRvcGljIG9mIE9CU0VSVkVEX1RPUElDUykge1xuICAgICAgU2VydmljZXMub2JzLnJlbW92ZU9ic2VydmVyKHRoaXMsIHRvcGljKTtcbiAgICB9XG5cbiAgICBmb3IgKGxldCB0b3BpYyBvZiBDT01QTEVUSU9OX1RPUElDUykge1xuICAgICAgU2VydmljZXMub2JzLmFkZE9ic2VydmVyKHRoaXMsIHRvcGljKTtcbiAgICB9XG4gICAgdGhpcy4jcHJvbWlzZUZpbmlzaGVkID0gbmV3IFByb21pc2U8dm9pZD4ocmVzb2x2ZSA9PiB7XG4gICAgICB0aGlzLiNyZXNvbHZlRmluaXNoZWQgPSByZXNvbHZlO1xuICAgIH0pO1xuICAgIHRoaXMuI3Byb21pc2VGaW5pc2hlZC50aGVuKCgpID0+IHtcbiAgICAgIHRyeSB7XG4gICAgICAgIHRoaXMuI2lzUmVzdG9yZWQgPSB0cnVlO1xuICAgICAgICBTZXJ2aWNlcy5vYnMubm90aWZ5T2JzZXJ2ZXJzKG51bGwsIHRoaXMuUkVTVE9SRURfVE9QSUMpO1xuICAgICAgfSBjYXRjaCAoZXgpIHtcbiAgICAgICAgY29uc29sZS5lcnJvcihcIlN0YXJ0dXBQZXJmb3JtYW5jZTogZXJyb3IgYWZ0ZXIgcmVzb2x2aW5nIHByb21pc2VcIiwgZXgpO1xuICAgICAgfVxuICAgIH0pO1xuICB9XG5cbiAgLyoqXG4gICAqIEZpbmlzaCB0aGUgbWVhc3VyZW1lbnQgYW5kIHN0b3AgbGlzdGVuaW5nLiBTYWZlIHRvIGNhbGwgbW9yZSB0aGFuIG9uY2UsXG4gICAqIGFuZCB0aGUgb25seSBwbGFjZSB0aGUgY29tcGxldGlvbiBvYnNlcnZlcnMgYXJlIHJlbW92ZWQuXG4gICAqL1xuICAjZmluaXNoKCkge1xuICAgIGlmICh0aGlzLiNoYXNGaXJlZCkge1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICB0aGlzLiNoYXNGaXJlZCA9IHRydWU7XG4gICAgaWYgKHRoaXMuI2RlYWRsaW5lVGltZXIpIHtcbiAgICAgIGxhenkuY2xlYXJUaW1lb3V0KHRoaXMuI2RlYWRsaW5lVGltZXIpO1xuICAgICAgdGhpcy4jZGVhZGxpbmVUaW1lciA9IG51bGw7XG4gICAgfVxuICAgIGZvciAobGV0IHRvcGljIG9mIENPTVBMRVRJT05fVE9QSUNTKSB7XG4gICAgICBTZXJ2aWNlcy5vYnMucmVtb3ZlT2JzZXJ2ZXIodGhpcywgdG9waWMpO1xuICAgIH1cbiAgICBsZXQgcmVzb2x2ZSA9IHRoaXMuI3Jlc29sdmVGaW5pc2hlZDtcbiAgICB0aGlzLiNyZXNvbHZlRmluaXNoZWQgPSBudWxsO1xuICAgIHRyeSB7XG4gICAgICByZXNvbHZlKCk7XG4gICAgfSBjYXRjaCAoZXgpIHtcbiAgICAgIGNvbnNvbGUuZXJyb3IoXCJTdGFydHVwUGVyZm9ybWFuY2U6IEVycm9yIHJlc29sdmluZyB0aGUgbWVhc3VyZVwiLCBleCk7XG4gICAgfVxuICB9XG5cbiAgI3N0YXJ0VGltZXIoKSB7XG4gICAgaWYgKHRoaXMuI2hhc0ZpcmVkKSB7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIGlmICh0aGlzLiNkZWFkbGluZVRpbWVyKSB7XG4gICAgICBsYXp5LmNsZWFyVGltZW91dCh0aGlzLiNkZWFkbGluZVRpbWVyKTtcbiAgICB9XG4gICAgdGhpcy4jZGVhZGxpbmVUaW1lciA9IGxhenkuc2V0VGltZW91dCgoKSA9PiB7XG4gICAgICB0aGlzLiNmaW5pc2goKTtcbiAgICB9LCBDT0xMRUNUX1JFU1VMVFNfQUZURVJfTVMpO1xuICB9XG5cbiAgb2JzZXJ2ZShzdWJqZWN0OiBuc0lTdXBwb3J0cywgdG9waWM6IHN0cmluZykge1xuICAgIHRyeSB7XG4gICAgICBzd2l0Y2ggKHRvcGljKSB7XG4gICAgICAgIGNhc2UgXCJzZXNzaW9uc3RvcmUtcmVzdG9yaW5nLW9uLXN0YXJ0dXBcIjpcbiAgICAgICAgY2FzZSBcInNlc3Npb25zdG9yZS1pbml0aWF0aW5nLW1hbnVhbC1yZXN0b3JlXCI6XG4gICAgICAgICAgdGhpcy4jb25SZXN0b3JhdGlvblN0YXJ0cygpO1xuICAgICAgICAgIGJyZWFrO1xuICAgICAgICBjYXNlIFwic2Vzc2lvbnN0b3JlLXdpbmRvd3MtcmVzdG9yZWRcIjpcbiAgICAgICAgICAvLyBSZXN0b3JpbmcgZmluaXNoZWQgd2l0aG91dCBhIHNpbmdsZSB3aW5kb3cgYmVpbmcgcmVzdG9yZWQsIHNvIG5vXG4gICAgICAgICAgLy8gdGFicyBhcmUgY29taW5nIGFuZCB0aGUgZGVhZGxpbmUgdGltZXIgd2FzIG5ldmVyIHN0YXJ0ZWQuXG4gICAgICAgICAgaWYgKHRoaXMuI2RlYWRsaW5lVGltZXIgPT09IG51bGwpIHtcbiAgICAgICAgICAgIHRoaXMuI2ZpbmlzaCgpO1xuICAgICAgICAgIH1cbiAgICAgICAgICBicmVhaztcbiAgICAgICAgY2FzZSBcInNlc3Npb25zdG9yZS1zaW5nbGUtd2luZG93LXJlc3RvcmVkXCI6XG4gICAgICAgICAge1xuICAgICAgICAgICAgLy8gU2Vzc2lvbiBSZXN0b3JlIGhhcyBqdXN0IG9wZW5lZCBhIHdpbmRvdyB3aXRoIChpbml0aWFsbHkgZW1wdHkpIHRhYnMuXG4gICAgICAgICAgICAvLyBTb21lIG9mIHRoZXNlIHRhYnMgd2lsbCBiZSByZXN0b3JlZCBlYWdlcmx5LCB3aGlsZSBvdGhlcnMgd2lsbCBiZVxuICAgICAgICAgICAgLy8gcmVzdG9yZWQgb24gZGVtYW5kLiBUaGUgcHJvY2VzcyBiZWNvbWVzIHVzYWJsZSBvbmx5IHdoZW4gYWxsIHdpbmRvd3NcbiAgICAgICAgICAgIC8vIGhhdmUgZmluaXNoZWQgcmVzdG9yZWQgdGhlaXIgZWFnZXIgdGFicy5cbiAgICAgICAgICAgIC8vXG4gICAgICAgICAgICAvLyBXaGlsZSBpdCB3b3VsZCBiZSBwb3NzaWJsZSB0byB0cmFjayB0aGUgcmVzdG9yYXRpb24gb2YgZWFjaCB0YWJcbiAgICAgICAgICAgIC8vIGZyb20gd2l0aGluIFNlc3Npb25SZXN0b3JlIHRvIGRldGVybWluZSBleGFjdGx5IHdoZW4gdGhlIHByb2Nlc3NcbiAgICAgICAgICAgIC8vIGJlY29tZXMgdXNhYmxlLCBleHBlcmllbmNlIHNob3dzIHRoYXQgdGhpcyBpcyB0b28gaW52YXNpdmUuIFJhdGhlcixcbiAgICAgICAgICAgIC8vIHdlIGVtcGxveSB0aGUgZm9sbG93aW5nIGhldXJpc3RpYzpcbiAgICAgICAgICAgIC8vIC0gd2UgbWFpbnRhaW4gYSB0aW1lciBvZiBgQ09MTEVDVF9SRVNVTFRTX0FGVEVSX01TYCB0aGF0IHdlIGV4cGVjdFxuICAgICAgICAgICAgLy8gICB3aWxsIGJlIHRyaWdnZXJlZCBvbmx5IG9uY2UgYWxsIHRhYnMgaGF2ZSBiZWVuIHJlc3RvcmVkO1xuICAgICAgICAgICAgLy8gLSB3aGVuZXZlciB3ZSByZXN0b3JlIGEgbmV3IHdpbmRvdyAoaGVuY2UgYSBidW5jaCBvZiBlYWdlciB0YWJzKSxcbiAgICAgICAgICAgIC8vICAgd2UgcG9zdHBvbmUgdGhlIHRpbWVyIHRvIGVuc3VyZSB0aGF0IHRoZSBuZXcgZWFnZXIgdGFicyBoYXZlXG4gICAgICAgICAgICAvLyAgIGBDT0xMRUNUX1JFU1VMVFNfQUZURVJfTVNgIHRvIGJlIHJlc3RvcmVkO1xuICAgICAgICAgICAgLy8gLSB3aGVuZXZlciBhIHRhYiBpcyByZXN0b3JlZCwgd2UgdXBkYXRlXG4gICAgICAgICAgICAvLyAgIGB0aGlzLiNsYXRlc3RSZXN0b3JlZFRpbWVTdGFtcGA7XG4gICAgICAgICAgICAvLyAtIGFmdGVyIGBDT0xMRUNUX1JFU1VMVFNfQUZURVJfTVNgLCB3ZSBjb2xsZWN0IHRoZSBmaW5hbCB2ZXJzaW9uXG4gICAgICAgICAgICAvLyAgIG9mIGB0aGlzLiNsYXRlc3RSZXN0b3JlZFRpbWVTdGFtcGAsIGFuZCB1c2UgaXQgdG8gZGV0ZXJtaW5lIHRoZVxuICAgICAgICAgICAgLy8gICBlbnRpcmUgZHVyYXRpb24gb2YgdGhlIGNvbGxlY3Rpb24uXG4gICAgICAgICAgICAvL1xuICAgICAgICAgICAgLy8gTm90ZSB0aGF0IHRoaXMgaGV1cmlzdGljIG1heSBiZSBpbmFjY3VyYXRlIGlmIGEgdXNlciBjbGlja3NcbiAgICAgICAgICAgIC8vIGltbWVkaWF0ZWx5IG9uIGEgcmVzdG9yZS1vbi1kZW1hbmQgdGFiIGJlZm9yZSB0aGUgZW5kIG9mXG4gICAgICAgICAgICAvLyBgQ09MTEVDVF9SRVNVTFRTX0FGVEVSX01TYC4gV2UgYXNzdW1lIHRoYXQgdGhpcyB3aWxsIG5vdFxuICAgICAgICAgICAgLy8gYWZmZWN0IHRvbyBtdWNoIHRoZSByZXN1bHRzLlxuICAgICAgICAgICAgLy9cbiAgICAgICAgICAgIC8vIFJlc2V0IHRoZSBkZWxheSwgdG8gZ2l2ZSB0aGUgdGFicyBhIGxpdHRsZSAobW9yZSkgdGltZSB0byByZXN0b3JlLlxuICAgICAgICAgICAgdGhpcy4jc3RhcnRUaW1lcigpO1xuXG4gICAgICAgICAgICAvLyBPYnNlcnZlIHRoZSByZXN0b3JhdGlvbiBvZiBhbGwgdGFicy4gV2UgYXNzdW1lIHRoYXQgYWxsIHRhYnMgb2YgdGhpc1xuICAgICAgICAgICAgLy8gd2luZG93IHdpbGwgaGF2ZSBiZWVuIHJlc3RvcmVkIGJlZm9yZSBgQ09MTEVDVF9SRVNVTFRTX0FGVEVSX01TYC5cbiAgICAgICAgICAgIC8vIFRoZSBsYXN0IGNhbGwgdG8gYG9ic2VydmVyYCB3aWxsIGxldCB1cyBkZXRlcm1pbmUgaG93IGxvbmcgaXQgdG9va1xuICAgICAgICAgICAgLy8gdG8gcmVhY2ggdGhhdCBwb2ludC5cbiAgICAgICAgICAgIGxldCB3aW4gPSBzdWJqZWN0IGFzIG5zSVN1cHBvcnRzICYge1xuICAgICAgICAgICAgICBnQnJvd3NlcjogeyB0YWJDb250YWluZXI6IEV2ZW50VGFyZ2V0IH07XG4gICAgICAgICAgICB9O1xuXG4gICAgICAgICAgICBsZXQgb2JzZXJ2ZXIgPSAoKSA9PiB7XG4gICAgICAgICAgICAgIENocm9tZVV0aWxzLmFkZFByb2ZpbGVyTWFya2VyKFwiU1NUYWJSZXN0b3JlZFwiKTtcbiAgICAgICAgICAgICAgdGhpcy4jbGF0ZXN0UmVzdG9yZWRUaW1lU3RhbXAgPSBEYXRlLm5vdygpO1xuICAgICAgICAgICAgfTtcbiAgICAgICAgICAgIHdpbi5nQnJvd3Nlci50YWJDb250YWluZXIuYWRkRXZlbnRMaXN0ZW5lcihcbiAgICAgICAgICAgICAgXCJTU1RhYlJlc3RvcmVkXCIsXG4gICAgICAgICAgICAgIG9ic2VydmVyXG4gICAgICAgICAgICApO1xuXG4gICAgICAgICAgICAvLyBPbmNlIHdlIGhhdmUgZmluaXNoZWQgY29sbGVjdGluZyB0aGUgcmVzdWx0cywgY2xlYW4gdXAgdGhlIG9ic2VydmVycy5cbiAgICAgICAgICAgIHRoaXMuI3Byb21pc2VGaW5pc2hlZC50aGVuKCgpID0+IHtcbiAgICAgICAgICAgICAgaWYgKCF3aW4uZ0Jyb3dzZXIudGFiQ29udGFpbmVyKSB7XG4gICAgICAgICAgICAgICAgLy8gTWF5IGJlIHVuZGVmaW5lZCBkdXJpbmcgc2h1dGRvd24gYW5kL29yIHNvbWUgdGVzdHMuXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xuICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgIHdpbi5nQnJvd3Nlci50YWJDb250YWluZXIucmVtb3ZlRXZlbnRMaXN0ZW5lcihcbiAgICAgICAgICAgICAgICBcIlNTVGFiUmVzdG9yZWRcIixcbiAgICAgICAgICAgICAgICBvYnNlcnZlclxuICAgICAgICAgICAgICApO1xuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgfVxuICAgICAgICAgIGJyZWFrO1xuICAgICAgICBkZWZhdWx0OlxuICAgICAgICAgIHRocm93IG5ldyBFcnJvcihgVW5leHBlY3RlZCB0b3BpYyAke3RvcGljfWApO1xuICAgICAgfVxuICAgIH0gY2F0Y2ggKGV4KSB7XG4gICAgICBjb25zb2xlLmVycm9yKFwiU3RhcnR1cFBlcmZvcm1hbmNlIGVycm9yXCIsIGV4LCAoZXggYXMgRXJyb3IpLnN0YWNrKTtcbiAgICAgIHRocm93IGV4O1xuICAgIH1cbiAgfVxufVxuXG5leHBvcnQgY29uc3QgU3RhcnR1cFBlcmZvcm1hbmNlID0gbmV3IF9TdGFydHVwUGVyZm9ybWFuY2UoKTtcbiJdLCJtYXBwaW5ncyI6IkFBQUE7QUFDQTtBQUNBOztBQUVBLFNBQVNBLFVBQVUsUUFBUSwyQ0FBMkM7QUFFdEUsTUFBTUMsSUFBSSxHQUFHRCxVQUFVLENBQUNFLFdBQVcsQ0FBQztFQUNsQ0MsWUFBWSxFQUFFLHNDQUFzQztFQUNwREMsVUFBVSxFQUFFO0FBQ2QsQ0FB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

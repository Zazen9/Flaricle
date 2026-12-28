# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Measure local video frame submission in a disposable headless Firefox profile."""

import argparse
import json
import shutil
import tempfile
from pathlib import Path

from marionette_driver.marionette import Marionette

TRIAL = """
const done = arguments[arguments.length - 1];
const video = document.createElement("video");
video.muted = true;
document.body.append(video);
const start = performance.now();
let firstMs, seekStart, seekMs, initialQuality;
function frame(now, info) {
  if (firstMs === undefined) {
    firstMs = info.presentationTime - start;
    seekStart = performance.now();
    video.currentTime = 2.5;
  } else if (seekMs === undefined && info.mediaTime >= 2.5 &&
             info.presentationTime >= seekStart) {
    seekMs = info.presentationTime - seekStart;
    initialQuality = video.getVideoPlaybackQuality();
  } else if (initialQuality && info.mediaTime >= 3.5) {
    const quality = video.getVideoPlaybackQuality();
    done({firstMs, seekMs, width: video.videoWidth, height: video.videoHeight,
          dropped: quality.droppedVideoFrames - initialQuality.droppedVideoFrames,
          frames: quality.totalVideoFrames - initialQuality.totalVideoFrames});
    return;
  }
  video.requestVideoFrameCallback(frame);
}
video.onerror = () => done({error: video.error.message});
video.requestVideoFrameCallback(frame);
video.src = "clip.webm";
video.play().catch(error => done({error: String(error)}));
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser", type=Path)
    parser.add_argument("clip", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        page = Path(directory) / "index.html"
        page.write_text("<!doctype html><title>Local playback benchmark</title>")
        shutil.copyfile(args.clip, page.with_name("clip.webm"))
        browser = Marionette(
            bin=str(args.browser.resolve()), port=0, headless=True,
            gecko_log=str(page.with_suffix(".log")),
        )
        try:
            browser.start_session()
            for trial in range(21):
                browser.navigate("about:blank")
                browser.navigate(page.as_uri())
                sample = browser.execute_async_script(
                    TRIAL, sandbox=None, script_timeout=15000
                )
                if "error" in sample or (sample["width"], sample["height"]) != (1920, 1080):
                    raise RuntimeError(sample)
                print(json.dumps({"trial": trial, **sample}), flush=True)
        finally:
            browser.cleanup()


if __name__ == "__main__":
    main()

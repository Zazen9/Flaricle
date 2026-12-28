# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Sample browser process-tree proportional set size on Linux across a tab cycle."""

import argparse
import json
import tempfile
import time
from pathlib import Path

import psutil
from marionette_driver.marionette import Marionette


def snapshot(parent):
    # Retry when a content process exits or starts during the measurement.
    for _ in range(5):
        processes = [parent, *parent.children(recursive=True)]
        try:
            pss = sum(proc.memory_full_info().pss for proc in processes)
        except psutil.NoSuchProcess:
            continue
        if set(processes) == {parent, *parent.children(recursive=True)}:
            return {"processes": len(processes), "pss_bytes": pss}
    raise RuntimeError("Browser process tree changed during five successive samples")


def run(binary, directory):
    page = directory / "article.html"
    page.write_text(
        "<!doctype html><title>Article</title>"
        + "".join(
            f"<section><h2>Section {i}</h2><p>Article text</p></section>"
            for i in range(1000)
        )
    )
    browser = Marionette(
        bin=str(binary.resolve()),
        port=0,
        headless=True,
        gecko_log=str(directory / "browser.log"),
    )
    try:
        browser.start_session()
        parent = psutil.Process(browser.process_id)
        original = browser.current_window_handle
        browser.navigate("about:blank")
        time.sleep(5)
        samples = {"initial": snapshot(parent)}
        tabs = []
        for index in range(10):
            handle = browser.open(type="tab")["handle"]
            tabs.append(handle)
            browser.switch_to_window(handle)
            browser.navigate(f"{page.as_uri()}?article={index}")
            if (
                browser.execute_script(
                    "return document.querySelectorAll('section').length"
                )
                != 1000
            ):
                raise RuntimeError("Incomplete article workload")
        time.sleep(5)
        samples["loaded"] = snapshot(parent)
        for handle in reversed(tabs):
            browser.switch_to_window(handle)
            browser.close()
        browser.switch_to_window(original)
        if browser.window_handles != [original]:
            raise RuntimeError("Unexpected surviving tab")
        time.sleep(10)
        samples["closed"] = snapshot(parent)
        return samples
    finally:
        browser.cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser", type=Path)
    args = parser.parse_args()
    for trial in range(5):
        with tempfile.TemporaryDirectory() as directory:
            print(
                json.dumps({"trial": trial, **run(args.browser, Path(directory))}),
                flush=True,
            )


if __name__ == "__main__":
    main()

# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Check persistent install and activation of the priority add-ons in a fresh profile."""

import argparse
import gc
import hashlib
import json
import tempfile
from pathlib import Path

from marionette_driver.addons import Addons
from marionette_driver.marionette import Marionette

INSPECT = """
const [id, done] = arguments;
const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
AddonManager.getAddonByID(id).then(addon => done(addon && {
    version: addon.version,
    active: addon.isActive && !!WebExtensionPolicy.getByID(id)?.active,
    signed: addon.signedState >= AddonManager.SIGNEDSTATE_SIGNED,
}));
"""


def check(browser, packages):
    browser.start_session()
    versions = {}
    for addon_id, path in packages.items():
        if Addons(browser).install(path=str(path.resolve()), temp=False) != addon_id:
            raise RuntimeError(f"Unexpected extension ID for {path}")

    for phase in ("installed", "restarted"):
        if phase == "restarted":
            browser.restart()
        with browser.using_context("chrome"):
            for addon_id in packages:
                state = browser.execute_async_script(INSPECT, script_args=[addon_id])
                if not state or not (state["active"] and state["signed"]):
                    raise RuntimeError(f"{addon_id} {phase}: {state}")
                if versions.setdefault(addon_id, state["version"]) != state["version"]:
                    raise RuntimeError(f"{addon_id} changed version during restart")
                print(json.dumps({"phase": phase, "id": addon_id, **state}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser", type=Path)
    parser.add_argument("bitwarden_xpi", type=Path)
    parser.add_argument("adguard_xpi", type=Path)
    args = parser.parse_args()
    packages = {
        "{446900e4-71c2-419f-a6a7-df9c091e268b}": args.bitwarden_xpi,
        "adguardadblocker@adguard.com": args.adguard_xpi,
    }
    for addon_id, path in packages.items():
        with path.open("rb") as package:
            digest = hashlib.file_digest(package, "sha256").hexdigest()
        print(json.dumps({"id": addon_id, "sha256": digest}))
    with tempfile.TemporaryDirectory() as directory:
        browser = Marionette(
            bin=str(args.browser.resolve()),
            headless=True,
            port=0,
            app_args=["-remote-allow-system-access"],
            prefs={"xpinstall.signatures.required": True},
            gecko_log=str(Path(directory) / "browser.log"),
        )
        try:
            check(browser, packages)
        finally:
            browser.cleanup()
            del browser
            gc.collect()


if __name__ == "__main__":
    main()

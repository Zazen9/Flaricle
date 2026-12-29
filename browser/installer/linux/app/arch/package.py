# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Package a local, branded Mach archive on the matching Arch Linux target."""

import argparse
import configparser
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile

HERE = Path(__file__).resolve().parent


def read_version(archive):
    config = configparser.ConfigParser(interpolation=None)
    with tarfile.open(archive, mode="r:xz") as package:
        ini = package.extractfile("firefox/application.ini")
        if not ini or "firefox/updater" in package.getnames():
            raise ValueError("Use the Arch mozconfig with the updater disabled")
        config.read_string(ini.read().decode("utf-8"))
    app = config["App"]
    for field, expected in (
        ("CodeName", "Flaricle"),
        ("RemotingName", "flaricle"),
        ("Profile", ".flaricle"),
        ("ID", "{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"),
    ):
        if app.get(field) != expected:
            raise ValueError(f"Expected {field}={expected} in application.ini")
    version, build_id = app["Version"], app["BuildID"]
    if not re.fullmatch(r"[0-9][0-9A-Za-z.]*", version) or not re.fullmatch(
        r"[0-9]{14}", build_id
    ):
        raise ValueError("Invalid application version or build ID")
    return f"{version}.{build_id}"


def digest(path):
    sha256 = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            sha256.update(block)
    return sha256.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path, help="New packaging directory")
    parser.add_argument("--release", type=int, default=1, help="Pacman pkgrel")
    parser.add_argument(
        "--nodeps",
        action="store_true",
        help="Skip installed Arch dependency checks when repacking on another distribution",
    )
    signing = parser.add_mutually_exclusive_group(required=True)
    signing.add_argument("--key", help="Package signing key fingerprint")
    signing.add_argument("--unsigned", action="store_true", help="Local checks only")
    args = parser.parse_args()
    if args.release < 1:
        parser.error("--release must be positive")
    if args.key is not None and not re.fullmatch(r"[0-9A-Fa-f]{40,64}", args.key):
        parser.error("Use the full signing key fingerprint")

    output = args.output.resolve()
    output.mkdir(parents=True)
    archive = output / "flaricle.tar.xz"
    desktop = output / "flaricle.desktop"
    shutil.copyfile(args.archive, archive)
    shutil.copyfile(HERE / desktop.name, desktop)
    template = (HERE / "PKGBUILD.in").read_text(encoding="utf-8")
    pkgbuild = (
        template.replace("@VERSION@", read_version(archive))
        .replace("@RELEASE@", str(args.release))
        .replace("@ARCHIVE_SHA256@", digest(archive))
        .replace("@DESKTOP_SHA256@", digest(desktop))
    )
    (output / "PKGBUILD").write_text(pkgbuild, encoding="utf-8")
    env = dict(os.environ, PKGEXT=".pkg.tar.zst")
    for name in ("PKGDEST", "SRCDEST", "BUILDDIR", "LOGDEST"):
        env[name] = str(output)
    flags = ["--sign", "--key", args.key] if args.key else ["--nosign"]
    if args.nodeps:
        flags.append("--nodeps")
    subprocess.run(["makepkg", *flags], cwd=output, env=env, check=True)
    (package,) = output.glob("flaricle-*.pkg.tar.zst")
    if args.key:
        subprocess.run(["gpg", "--verify", f"{package}.sig", package], check=True)
    print(package)


if __name__ == "__main__":
    main()

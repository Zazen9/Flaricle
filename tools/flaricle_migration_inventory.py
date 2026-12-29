# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Inventory the Git working tree and an existing packaged desktop browser."""

import argparse
import csv
import gzip
import json
import os
import subprocess
import zipfile
from collections import Counter, defaultdict
from functools import cache
from pathlib import Path, PurePosixPath


def git(*args):
    return subprocess.check_output(["git", *args])


def paths(*args):
    return set(os.fsdecode(git(*args)).rstrip("\0").split("\0")) - {""}


LANGUAGES = {
    "JavaScript": "js mjs cjs jsx",
    "TypeScript": "ts tsx mts cts",
    "Rust": "rs",
    "C-family implementation": "c cc cpp cxx m mm",
    "C-family header": "h hh hpp hxx inl",
    "Java/Kotlin": "java kt kts",
    "Python": "py",
    "Assembly": "asm s",
    "Interface": "idl webidl ipdl ipdlh udl",
}
SUFFIXES = {ext: lang for lang, exts in LANGUAGES.items() for ext in exts.split()}
LEGACY = {"JavaScript", "C-family implementation", "C-family header", "Java/Kotlin"}
TARGET = {"TypeScript", "Rust"}
TEST_DIRS = set(
    "test tests testing gtest gtests jit-test jsapi-tests reftests crashtests "
    "mochitest mochitests xpcshell marionette wpt web-platform-tests test262 "
    "__tests__ fixtures examples benchmarks fuzz fuzzing".split()
)


def language(name):
    if name.endswith((".d.ts", ".d.mts", ".d.cts")):
        return "Type declarations"
    stem, dot, suffix = name.rpartition(".")
    return SUFFIXES.get(suffix.lower(), "Other") if stem and dot else "Other"


def classify(path, lang, changed, vendor_dirs):
    parts = path.split("/")
    dirs = set(parts[:-1])
    name = parts[-1]
    if dirs & TEST_DIRS or ".test." in name or ".spec." in name:
        return "Tests, fixtures or examples"
    if dirs.intersection({"third_party", "vendor", "vendored", "node_modules"}) or any(
        path.startswith(prefix) for prefix in vendor_dirs
    ):
        return "Import or vendor metadata subtree"
    if dirs.intersection({"generated", "__generated__"}) or lang == "Type declarations":
        return "Generated path or declarations"
    if (
        len(parts) == 1
        or parts[0]
        in {
            "build",
            "tools",
            "python",
            "config",
            "taskcluster",
            "docs",
            ".github",
            ".agents",
        }
    ) or (
        name.startswith(("webpack.", "jest.config.", "eslint.config.", ".eslintrc."))
        or path.startswith("browser/tools/emit-typescript.")
        or (path.startswith("browser/branding/") and name == "firefox-branding.js")
        or path in {"browser/app/profile/firefox.js", "modules/libpref/init/all.js"}
    ):
        return "Tooling, documentation or configuration"
    if lang in LEGACY:
        return "Fork legacy review" if changed else "Inherited legacy review"
    if lang in TARGET:
        return "Fork target language" if changed else "Inherited target language"
    return "Other file or language"


def record_packages(package, manifest, files, output):
    root_prefix = str(Path.cwd()) + os.sep
    installed = {}
    for line in manifest.read_text().split("\n"):
        fields = line.split("\x1f")
        if len(fields) >= 3 and fields[0] in {"1", "2", "7"}:
            src = fields[2].removeprefix(root_prefix)
            if src in files:
                installed[fields[1]] = src
    modules = Counter()
    with (output / "packaged-scripts.csv").open("w") as stream:
        writer = csv.writer(stream)
        writer.writerow(["archive", "entry", "direct_source", "system_module"])
        for archive in sorted(package.rglob("*")):
            if archive.suffix in {".ja", ".xpi"}:
                with zipfile.ZipFile(archive) as z:
                    names = [n for n in z.namelist() if language(n) == "JavaScript"]
            elif archive.is_file() and language(archive.name) == "JavaScript":
                names = [archive.name]
            else:
                continue
            for name in names:
                dest = (archive.parent / name).relative_to(package).as_posix()
                source = installed.get(dest, "")
                if not source:
                    staged = manifest.parent.parent / "dist/bin" / dest
                    if staged.is_symlink():
                        target = str(staged.resolve()).removeprefix(root_prefix)
                        if target in files:
                            source = target
                writer.writerow([
                    archive.relative_to(package),
                    name,
                    source,
                    name.endswith(".sys.mjs"),
                ])
                modules["script entries"] += 1
                modules["system module entries"] += name.endswith(".sys.mjs")
                modules["entries mapped to Git source"] += bool(source)
    return modules


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--package", type=Path)
    parser.add_argument("--install-manifest", type=Path)
    parser.add_argument("--compile-commands", type=Path)
    args = parser.parse_args()
    if bool(args.package) != bool(args.install_manifest):
        parser.error("supply both --package and --install-manifest")
    os.chdir(os.fsdecode(git("rev-parse", "--show-toplevel")).strip())
    args.output.mkdir(parents=True, exist_ok=True)
    upstream = paths("ls-tree", "-rz", "--name-only", args.base)
    files = paths("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    files -= paths("ls-files", "-z", "--deleted")
    changed = paths("diff", "--name-only", "--no-renames", "-z", args.base) | (
        files - upstream
    )
    markers = {
        "moz.build",
        "Cargo.toml",
        "package.json",
        "build.gradle",
        "build.gradle.kts",
    }
    manifests = {p.rpartition("/")[0] for p in files if p.rpartition("/")[2] in markers}
    vendors = tuple(
        p.removesuffix("moz.yaml") for p in files if p.endswith("/moz.yaml")
    )
    vendors += ("gfx/wr/", "security/nss/", "nsprpub/", "intl/icu/", "other-licenses/")

    @cache
    def boundary(directory):
        if not directory:
            return "."
        if directory in manifests:
            return directory
        return boundary(directory.rpartition("/")[0])

    churn = {}
    for entry in os.fsdecode(
        git("diff", "--no-renames", "--numstat", "-z", args.base)
    ).split("\0"):
        if entry:
            plus, minus, path = entry.split("\t", 2)
            churn[path] = (plus, minus)

    groups = defaultdict(Counter)
    statuses = Counter()
    languages = Counter()
    fork_languages = defaultdict(Counter)
    provenance = Counter()
    with gzip.open(args.output / "paths.csv.gz", "wt") as all_stream, (
        args.output / "fork-review.csv"
    ).open("w") as fork_stream:
        all_rows = csv.writer(all_stream)
        fork_rows = csv.writer(fork_stream)
        columns = [
            "path",
            "manifest_directory",
            "language",
            "provenance",
            "disposition",
        ]
        all_rows.writerow(columns)
        fork_rows.writerow([*columns, "added_lines", "removed_lines", "next_action"])
        for p in sorted(files):
            lang = language(PurePosixPath(p).name)
            state = classify(p, lang, p in changed, vendors)
            origin = (
                "added"
                if p not in upstream
                else "modified"
                if p in changed
                else "inherited"
            )
            directory = boundary(p.rpartition("/")[0])
            row = [p, directory, lang, origin, state]
            all_rows.writerow(row)
            if state == "Fork legacy review":
                plus, minus = churn.get(p, ("", ""))
                if origin == "added" and not plus:
                    plus, minus = str(len(Path(p).read_bytes().splitlines())), "0"
                if plus == "0":
                    action = "Removal-only delta; retain upstream remainder"
                elif origin == "added" and lang == "JavaScript":
                    action = "Port standalone fork module to TypeScript"
                elif lang == "JavaScript":
                    action = "Review surviving fork behavior for TypeScript extraction"
                elif lang == "C-family header":
                    action = "Review with the corresponding implementation"
                else:
                    action = "Review surviving native logic and Gecko adapter boundary"
                fork_rows.writerow([*row, plus, minus, action])
            groups[directory][state] += 1
            statuses[state] += 1
            languages[lang] += 1
            provenance[origin] += 1
            if state.startswith("Fork "):
                fork_languages[state][lang] += 1

    with (args.output / "manifest-directories.csv").open("w") as stream:
        w = csv.writer(stream)
        keys = sorted(statuses)
        w.writerow(["manifest_directory", "total", *keys])
        for directory, counts in sorted(groups.items()):
            w.writerow([directory, counts.total(), *(counts[k] for k in keys)])

    summary = {
        "head": git("rev-parse", "HEAD").decode().strip(),
        "base": git("rev-parse", args.base).decode().strip(),
        "baseline_paths": len(upstream),
        "current_paths": len(files),
        "deleted_since_base": len(upstream - files),
        "provenance": provenance,
        "languages": languages,
        "dispositions": statuses,
        "fork_languages": fork_languages,
        "manifest_groups_with_files": len(groups),
        "fork_review_groups": sum(
            bool(c["Fork legacy review"]) for c in groups.values()
        ),
    }
    if args.compile_commands:
        database = json.loads(args.compile_commands.read_bytes())
        native = set()
        for command in database:
            source = Path(command["directory"]) / command["file"]
            if source.is_relative_to(Path.cwd()):
                relative = source.relative_to(Path.cwd()).as_posix()
                if relative in files:
                    native.add(relative)
        with (args.output / "native-compile-inputs.csv").open("w") as stream:
            writer = csv.writer(stream)
            writer.writerow(["path", "manifest_directory", "disposition"])
            for path in sorted(native):
                writer.writerow([
                    path,
                    boundary(path.rpartition("/")[0]),
                    classify(path, language(Path(path).name), path in changed, vendors),
                ])
        summary["native compile database"] = {
            "entries": len(database),
            "unique Git source paths": len(native),
        }
    if args.package:
        summary["package"] = record_packages(
            args.package, args.install_manifest, files, args.output
        )
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()

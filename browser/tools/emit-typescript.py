# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import argparse
import hashlib
import json
import subprocess
from pathlib import Path


def emit(output, source, topsrcdir, node):
    digest = hashlib.sha256(source.read_text(encoding="utf-8").encode()).hexdigest()
    stamp = f"// TypeScript source SHA-256: {digest}"
    if not node:
        snapshot = source.parent / "generated" / source.with_suffix(".mjs").name
        code = snapshot.read_text(encoding="utf-8")
        if stamp not in code.splitlines()[-2:]:
            raise ValueError(
                f"Refresh {snapshot} from a Node-enabled build of {source}"
            )
        output.write(code)
        return {str(snapshot)}

    emitter = Path(__file__).with_suffix(".cjs")
    name = source.relative_to(topsrcdir).as_posix()
    data = json.loads(subprocess.check_output([node, emitter, source, name]))
    output.write(data["code"] + "\n" + stamp + "\n")
    output.write(
        "//# sourceMappingURL=data:application/json;base64," + data["sourceMap"] + "\n"
    )
    return set(data["dependencies"])


def main(output, source):
    import buildconfig

    return emit(
        output,
        Path(source).resolve(),
        buildconfig.topsrcdir,
        buildconfig.substs.get("NODEJS"),
    )


if __name__ == "__main__":
    from io import StringIO

    parser = argparse.ArgumentParser(description="Refresh offline TypeScript snapshots")
    parser.add_argument("--node", default="node")
    parser.add_argument("sources", type=Path, nargs="+")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    for source in args.sources:
        source = source.resolve()
        buffer = StringIO()
        emit(buffer, source, root, args.node)
        snapshot = source.parent / "generated" / source.with_suffix(".mjs").name
        snapshot.parent.mkdir(exist_ok=True)
        if (
            not snapshot.exists()
            or snapshot.read_text(encoding="utf-8") != buffer.getvalue()
        ):
            snapshot.write_text(buffer.getvalue(), encoding="utf-8")

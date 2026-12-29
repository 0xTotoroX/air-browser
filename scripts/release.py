"""Build portable archives for a reviewed Air Browser source tree.

[INPUT] Air build and install entry points, optionally a trusted offline LoreLab bundle and native source kit.
[OUTPUT] Deterministic ZIP archives and SHA256SUMS.txt in a new directory.
[ROLE] Package from empty staging directories. Never read installed profiles or publish to a remote.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
BASE_PERMISSIONS = {"activeTab", "favicon", "scripting", "storage"}
NATIVE_FILES = ("host.py", "install.py", "public_captions.py", "LICENSE")


def read_file(path: Path) -> bytes:
    if path.is_symlink() or not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f"Missing or unsafe release input: {path.name}")
    return path.read_bytes()


def install(folder: Path, component: Path | None = None) -> tuple[str, dict[str, bytes]]:
    args = ["node", "install.mjs", "browser", str(folder)]
    if component:
        args.extend(["--lorelab", str(component)])
    subprocess.run(args, cwd=ROOT, check=True, env={**os.environ, "TMPDIR": str(folder.parent)})
    files = {p.relative_to(folder).as_posix(): read_file(p) for p in folder.rglob("*") if not p.is_dir()}
    manifest = json.loads(files["manifest.json"])
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or manifest.get("version_name", version) != version:
        raise ValueError("A stable version is required")
    if manifest.get("key") or manifest.get("host_permissions") or set(manifest["permissions"]) != BASE_PERMISSIONS:
        raise ValueError("Unexpected identity or mandatory browser permissions")
    if set(manifest.get("optional_permissions", [])) & {"debugger", "management", "downloads"}:
        raise ValueError("Unexpected optional permissions")
    if files["bookmarks.json"] != read_file(ROOT / "src/default-bookmarks.json"):
        raise ValueError("Only the public bookmark template may ship")
    if any(p.startswith("opencli/") or p.endswith(("group-order.json", ".log", ".ldb")) for p in files):
        raise ValueError("A local-only file entered the package")
    if ("lorelab/module.json" in files) != bool(component):
        raise ValueError("Unexpected LoreLab installation state")
    if component and "lorelab/NOTICE.txt" not in files:
        raise ValueError("Missing LoreLab notices")
    files["THIRD_PARTY_NOTICES.md"] = re.sub(
        r"\]\((?!https?://|#)([^)]+)\)",
        rf"](https://github.com/0xTotoroX/air-browser/blob/v{version}/\1)",
        read_file(ROOT / "THIRD_PARTY_NOTICES.md").decode(),
    ).encode()
    return version, files


def archive(target: Path, entries: dict[str, bytes]) -> str:
    with ZipFile(target, "x", compression=ZIP_DEFLATED) as z:
        for name, data in sorted(entries.items()):
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(target) as z:
        if z.testzip() or z.namelist() != sorted(entries) or any(z.read(k) != v for k, v in entries.items()):
            raise ValueError("Archive verification failed")
    return hashlib.sha256(target.read_bytes()).hexdigest() + "  " + target.name


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New release directory")
    parser.add_argument("--lorelab", type=Path, help="Trusted offline component containing module.json")
    parser.add_argument("--connector", type=Path, help="Trusted native source kit with its LICENSE")
    args = parser.parse_args()
    if bool(args.lorelab) != bool(args.connector):
        parser.error("Provide both --lorelab and --connector for the optional edition")
    destination = args.output.resolve()
    if destination.exists():
        parser.error("Choose a new output directory to avoid replacing previous artifacts")
    subprocess.run(["node", "build.mjs", "browser"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix="air-dist-") as stage:
        root = Path(stage)
        version, standard = install(root / "air")
        packages = {f"Air-Browser-{version}.zip": standard}
        if args.lorelab:
            module_version, module = install(root / "extended", args.lorelab.resolve())
            if module_version != version:
                raise ValueError("Mismatched browser versions")
            entries = {"extension/" + name: data for name, data in module.items()}
            for name in NATIVE_FILES:
                entries["native/" + name] = read_file(args.connector / name)
            entries["README.md"] = read_file(ROOT / "scripts/lorelab-archive.md").replace(
                b"@AIR_VERSION@", version.encode()
            )
            packages[f"Air-Browser-LoreLab-{version}.zip"] = entries
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".air-publish-") as staging:
            output = Path(staging)
            sums = [archive(output / name, entries) for name, entries in packages.items()]
            (output / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")
            output.rename(destination)
            print("\n".join(sums))


if __name__ == "__main__":
    main()

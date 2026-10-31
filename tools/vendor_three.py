#!/usr/bin/env python3
"""Download, verify and prepare three.js r158 for the single-file build.

The npm tarball is the source of truth: its SHA-512 integrity is pinned from
the npm registry metadata.  We extract package/build/three.min.js and the
package root LICENSE, then remove only the build's leading deprecation
console.warn (the game must not print warnings) and make the UMD function
expression syntactically valid as a statement by prefixing it with "!".

Outputs (all gitignored, under .tmp/vendor/):
  three-0.158.0.tgz   verified npm cache
  three.inline.js     transformed UMD build ready to be inlined
  LICENSE.three       package root MIT license
  meta.json           hashes / sizes / source URL

Only Python's standard library is used.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".tmp" / "vendor"
TARBALL = CACHE_DIR / "three-0.158.0.tgz"
OUT_JS = CACHE_DIR / "three.inline.js"
OUT_LICENSE = CACHE_DIR / "LICENSE.three"
OUT_META = CACHE_DIR / "meta.json"

VERSION = "0.158.0"
SOURCE_URL = "https://registry.npmjs.org/three/-/three-0.158.0.tgz"
EXPECTED_INTEGRITY = (
    "sha512-TALj4EOpdDPF1henk2Q+s17K61uEAAWQ7TJB68nr7FKxqwyDr3msOt5IWdbGm4TaWKjrtWS8DJJWe9JnvsWOhQ=="
)
EXPECTED_SHASUM = "03ddd5b60ce9c31be8fb69f27a6d9efd49908ac3"
EXPECTED_MIN_SHA256 = "3b3a1c97de3ce65ec5b28c28d9f2805a738e9651622691ba771aa95c79d41d51"
LICENSE_MARKER = b"/**\n * @license"
UMD_START = b"function(t,e)"
MIN_SIZE = 651_651


def sha512_integrity(data: bytes) -> str:
    return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def download(url: str, timeout: int = 90) -> bytes:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "the-golden-wrapper-build/1.0",
            "Accept": "application/octet-stream",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def ensure_tarball() -> bytes:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if TARBALL.exists():
        data = TARBALL.read_bytes()
        if sha512_integrity(data) == EXPECTED_INTEGRITY and hashlib.sha1(data).hexdigest() == EXPECTED_SHASUM:
            print(f"[vendor] using cached tarball ({len(data):,} bytes)")
            return data
        print("[vendor] cached tarball failed verification; redownloading")
    print(f"[vendor] downloading {SOURCE_URL}")
    data = download(SOURCE_URL)
    if sha512_integrity(data) != EXPECTED_INTEGRITY:
        raise SystemExit(
            "[vendor] SHA-512 integrity mismatch\n"
            f"expected {EXPECTED_INTEGRITY}\nactual   {sha512_integrity(data)}"
        )
    if hashlib.sha1(data).hexdigest() != EXPECTED_SHASUM:
        raise SystemExit("[vendor] SHA-1 shasum mismatch")
    TARBALL.write_bytes(data)
    print(f"[vendor] downloaded and verified ({len(data):,} bytes)")
    return data


def extract(tarball: bytes) -> tuple[bytes, bytes]:
    import io

    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as archive:
        min_js = archive.extractfile("package/build/three.min.js")
        license_file = archive.extractfile("package/LICENSE")
        if min_js is None or license_file is None:
            raise SystemExit("[vendor] expected files are missing from tarball")
        return min_js.read(), license_file.read()


def transform(min_js: bytes) -> bytes:
    if len(min_js) != MIN_SIZE:
        raise SystemExit(f"[vendor] unexpected three.min.js size: {len(min_js):,}")
    if sha256_hex(min_js) != EXPECTED_MIN_SHA256:
        raise SystemExit("[vendor] three.min.js SHA-256 mismatch")

    marker_at = min_js.find(LICENSE_MARKER)
    if marker_at < 0:
        raise SystemExit("[vendor] license marker not found in three.min.js")

    prefix = min_js[:marker_at]
    if b"console.warn(" not in prefix:
        raise SystemExit("[vendor] expected build deprecation warning at the top of three.min.js")
    if b"r160" not in prefix:
        raise SystemExit("[vendor] unexpected deprecation warning prefix; refusing to modify")

    body = min_js[marker_at:]
    license_end = body.find(b"*/")
    if license_end < 0:
        raise SystemExit("[vendor] malformed license block")
    license_end += 2
    rest = body[license_end:]
    stripped = rest.lstrip()
    if not stripped.startswith(UMD_START):
        raise SystemExit("[vendor] UMD function expression not found after license block")

    # Replace only the first occurrence of the UMD function expression; the
    # legal license comment is preserved verbatim.
    rest = rest.replace(UMD_START, b"!" + UMD_START, 1)
    transformed = body[:license_end] + rest

    if b"</script" in transformed.lower():
        raise SystemExit("[vendor] transformed build contains a </script> sequence")
    if len(transformed) != len(body) + 1:
        raise SystemExit("[vendor] unexpected transformed size")
    return transformed


def main() -> int:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    tarball = ensure_tarball()
    min_js, license_text = extract(tarball)
    transformed = transform(min_js)

    if not license_text.startswith(b"The MIT License"):
        raise SystemExit("[vendor] package LICENSE is not the expected MIT text")
    if b"three.js authors" not in license_text:
        raise SystemExit("[vendor] package LICENSE does not mention three.js authors")

    OUT_JS.write_bytes(transformed)
    OUT_LICENSE.write_bytes(license_text)
    meta = {
        "name": "three",
        "version": VERSION,
        "source_url": SOURCE_URL,
        "tarball_bytes": len(tarball),
        "tarball_integrity": EXPECTED_INTEGRITY,
        "tarball_shasum": EXPECTED_SHASUM,
        "three_min_bytes": len(min_js),
        "three_min_sha256": sha256_hex(min_js),
        "inline_bytes": len(transformed),
        "inline_sha256": sha256_hex(transformed),
        "license_bytes": len(license_text),
        "license_sha256": sha256_hex(license_text),
        "transform": "removed leading r158 UMD deprecation console.warn; prefixed UMD function with !; license block preserved",
        "script_close_sequences": transformed.lower().count(b"</script"),
    }
    OUT_META.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"[vendor] three.min.js        {len(min_js):,} B  sha256 {sha256_hex(min_js)}")
    print(f"[vendor] inline build        {len(transformed):,} B  sha256 {sha256_hex(transformed)}")
    print(f"[vendor] MIT license        {len(license_text):,} B")
    print(f"[vendor] wrote {OUT_JS.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

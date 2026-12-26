#!/usr/bin/env python3
"""Print the versionCode and versionName of an Android App Bundle (.aab).

Stdlib only (no bundletool download in CI). The bundle stores
base/manifest/AndroidManifest.xml as an aapt2 protobuf XmlNode. Each
XmlAttribute message has name in field 2 and the plain value string in
field 3, so a generic protobuf walk is enough.

Usage: aab_version.py path/to/app.aab
Output: two lines, "versionCode=<n>" and "versionName=<s>". Exit 1 if not found.
"""
import sys
import zipfile

MANIFEST = "base/manifest/AndroidManifest.xml"


def _varint(buf, i):
    shift = 0
    out = 0
    while True:
        if i >= len(buf):
            raise ValueError("truncated varint")
        b = buf[i]
        i += 1
        out |= (b & 0x7F) << shift
        if not b & 0x80:
            return out, i
        shift += 7
        if shift > 63:
            raise ValueError("varint too long")


def parse(buf):
    """Parse buf as a protobuf message: list of (field, wiretype, value)."""
    fields = []
    i = 0
    while i < len(buf):
        key, i = _varint(buf, i)
        field, wt = key >> 3, key & 7
        if field == 0:
            raise ValueError("field 0")
        if wt == 0:
            val, i = _varint(buf, i)
        elif wt == 1:
            val, i = buf[i:i + 8], i + 8
        elif wt == 2:
            n, i = _varint(buf, i)
            if i + n > len(buf):
                raise ValueError("truncated bytes")
            val, i = buf[i:i + n], i + n
        elif wt == 5:
            val, i = buf[i:i + 4], i + 4
        else:
            raise ValueError("bad wire type")
        if i > len(buf):
            raise ValueError("truncated")
        fields.append((field, wt, val))
    return fields


def find_attrs(buf, wanted, found, depth=0):
    if depth > 40:
        return
    try:
        fields = parse(buf)
    except ValueError:
        return
    by = {}
    for f, wt, v in fields:
        if wt == 2:
            by.setdefault(f, v)
    name = by.get(2)
    if name in wanted and 3 in by and name not in found:
        try:
            found[name] = by[3].decode("utf-8")
        except UnicodeDecodeError:
            pass
    for f, wt, v in fields:
        if wt == 2 and len(v) > 1:
            find_attrs(v, wanted, found, depth + 1)


def main():
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    with zipfile.ZipFile(sys.argv[1]) as z:
        data = z.read(MANIFEST)
    found = {}
    find_attrs(data, {b"versionCode", b"versionName"}, found)
    if b"versionCode" not in found:
        print("versionCode not found in " + MANIFEST, file=sys.stderr)
        return 1
    print("versionCode=" + found[b"versionCode"])
    print("versionName=" + found.get(b"versionName", ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())

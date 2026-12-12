"""Build St. Cloud's static site assets from the approved heritage-park-web.zip."""
import argparse
import base64
import gzip
import json
from pathlib import Path
import re
import struct
import zipfile


def keep(doc, key, indices):
    order = sorted(set(indices))
    doc[key] = [doc[key][index] for index in order]
    return {old: new for new, old in enumerate(order)}


def texture_slots(item):
    for name, value in item.items():
        if isinstance(value, dict):
            if name.endswith("Texture") and "index" in value:
                yield value
            else:
                yield from texture_slots(value)


def fixed_finishes(packed):
    """Keep the default material on every primitive and compact both real and meshopt buffer references."""
    glb = gzip.decompress(packed)
    length = struct.unpack_from("<I", glb, 12)[0]
    doc = json.loads(glb[20:20 + length])
    binary = memoryview(glb)[28 + length:]
    variant = "KHR_materials_variants"
    doc["extensionsUsed"].remove(variant)
    del doc["extensions"][variant]
    if not doc["extensions"]:
        del doc["extensions"]

    primitives = [p for mesh in doc["meshes"] for p in mesh["primitives"]]
    materials = keep(doc, "materials", (p["material"] for p in primitives))
    for p in primitives:
        if variant in p.get("extensions", {}):
            del p["extensions"][variant]
            if not p["extensions"]:
                del p["extensions"]
        p["material"] = materials[p["material"]]

    slots = [slot for m in doc["materials"] for slot in texture_slots(m)]
    textures = keep(doc, "textures", (slot["index"] for slot in slots))
    for slot in slots:
        slot["index"] = textures[slot["index"]]
    basis = [t["extensions"]["KHR_texture_basisu"] for t in doc["textures"]]
    images = keep(doc, "images", (t["source"] for t in basis))
    for t in basis:
        t["source"] = images[t["source"]]

    refs = [*doc["images"], *doc["accessors"]]
    views = keep(doc, "bufferViews", (ref["bufferView"] for ref in refs))
    for ref in refs:
        ref["bufferView"] = views[ref["bufferView"]]
    out = bytearray()
    for view in doc["bufferViews"]:
        # Meshopt views refer to a virtual decoded buffer and a separate physical compressed span.
        span = view.get("extensions", {}).get("EXT_meshopt_compression", view)
        if span["buffer"] != 0:
            raise ValueError("Unexpected source buffer")
        start = span.get("byteOffset", 0)
        out.extend(b"\x00" * (-len(out) % 4))
        span["byteOffset"] = len(out)
        out.extend(binary[start:start + span["byteLength"]])
    doc["buffers"][0]["byteLength"] = len(out)
    out.extend(b"\x00" * (-len(out) % 4))
    header = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    result = struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(out), len(header), b"JSON")
    result += header + struct.pack("<I4s", len(out), b"BIN\x00") + out
    return gzip.compress(result, compresslevel=8, mtime=0)


def package(archive, target):
    target.mkdir(parents=True, exist_ok=True)
    (target / "references").mkdir(exist_ok=True)
    runtime = Path(__file__).resolve().parents[1] / "st-cloud" / "scene" / "runtime.js"
    if (target / "runtime.js").resolve() != runtime:
        (target / "runtime.js").write_bytes(runtime.read_bytes())
    with zipfile.ZipFile(archive) as source:
        html = source.read("index.html").decode()
        data = json.loads(re.search(r'<script id="park-data" type="application/json">(.*?)</script>', html, re.S)[1])
        (target / "park.glb.gz").write_bytes(fixed_finishes(source.read(data["sceneUrl"])))
        credits = source.read("CREDITS.txt").rstrip() + b"\n\n"
        credits += b"Floating crown lighting\nAutumn Park by Sergej Majboroda, Poly Haven (CC0).\nhttps://polyhaven.com/a/autumn_park\n"
        credits += b"\n" + (runtime.parents[2] / "lighting" / "CREDITS.txt").read_bytes()
        (target / "CREDITS.txt").write_bytes(credits)
        for key, encoded in data["decoder"].items():
            (target / ("basis_transcoder." + key)).write_bytes(base64.b64decode(encoded))
        (target / "daylight.hdr").write_bytes(base64.b64decode(data["hdr"]))
        (target / "sky.jpg").write_bytes(base64.b64decode(data["sky"].split(",", 1)[1]))
        # Preserve the poses but omit the three views containing storefront
        # or pylon signage. Remove stale copies on a subsequent rebuild.
        for key in ("6573", "6575", "6527"):
            data["shots"][key].pop("photo", None)
            (target / "references" / (key + ".webp")).unlink(missing_ok=True)
        photos = (p["photo"] for p in data["shots"].values() if p.get("photo"))
        for name in [data["aerial"], *photos, *(p["photo"] for p in data["track"])]:
            (target / "references" / Path(name).name).write_bytes(source.read(name))
        metadata = {key: data[key] for key in ("shots", "track", "outline", "aerial")}
        (target / "survey.json").write_text(json.dumps(metadata, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--target", type=Path, default=Path(__file__).resolve().parents[1] / "st-cloud" / "scene")
    args = parser.parse_args()
    package(args.archive, args.target)

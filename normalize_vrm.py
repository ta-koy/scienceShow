"""Scale a Shapeweld VRM 0.x in its rest pose to a target height in centimeters."""

import argparse
import json
import math
from pathlib import Path
import struct

import numpy as np


class Avatar:
    def __init__(self, data):
        if len(data) < 28:
            raise ValueError("GLB 2形式のVRMが必要です")
        try:
            magic, version, size, n, kind = struct.unpack_from("<4sIII4s", data)
        except struct.error:
            raise ValueError("GLB 2形式のVRMが必要です") from None
        if (magic, version, size, kind) != (b"glTF", 2, len(data), b"JSON") or n > len(data) - 28:
            raise ValueError("GLB 2形式のVRMが必要です")
        try:
            self.model = json.loads(data[20:20 + n])
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("VRMのJSONを読み込めません") from None
        if not isinstance(self.model, dict):
            raise ValueError("VRMのJSONを読み込めません")
        length, tag = struct.unpack_from("<I4s", data, 20 + n)
        self.buffer = bytearray(data[28 + n:])
        if tag != b"BIN\0" or len(self.buffer) != length:
            raise ValueError("埋め込みバッファが必要です")
        extensions = self.model.get("extensions")
        self.vrm = extensions.get("VRM") if isinstance(extensions, dict) else None
        if not isinstance(self.vrm, dict) or self.model.get("animations"):
            raise ValueError("静止ポーズのVRM 0.xを指定してください")
        secondary = self.vrm.get("secondaryAnimation")
        if isinstance(secondary, dict) and any(secondary.values()):
            raise ValueError("揺れ物を設定する前のVRMを指定してください")

    def accessor(self, index):
        entry = self.model["accessors"][index]
        view = self.model["bufferViews"][entry["bufferView"]]
        if view.get("buffer", 0) != 0 or "sparse" in entry:
            raise ValueError("単一バッファに頂点が入ったVRMを指定してください")
        dtype = np.dtype({5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2",
                          5125: "<u4", 5126: "<f4"}[entry["componentType"]])
        width = {"VEC3": 3, "VEC4": 4, "MAT4": 16}[entry["type"]]
        return np.ndarray(
            (entry["count"], width), dtype, buffer=self.buffer,
            offset=view.get("byteOffset", 0) + entry.get("byteOffset", 0),
            strides=(view.get("byteStride", width * dtype.itemsize), dtype.itemsize),
        )

    def matrices(self):
        world = {}

        def visit(index, parent):
            node = self.model["nodes"][index]
            if "matrix" in node:
                local = np.array(node["matrix"]).reshape(4, 4).T
            else:
                x, y, z, w = node.get("rotation", [0, 0, 0, 1])
                rotation = np.array([
                    [1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
                    [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
                    [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)],
                ])
                local = np.eye(4)
                local[:3, :3] = rotation * np.array(node.get("scale", [1, 1, 1]))
                local[:3, 3] = node.get("translation", [0, 0, 0])
            world[index] = parent @ local
            for child in node.get("children", []):
                visit(child, world[index])

        scene = self.model["scenes"][self.model.get("scene", 0)]
        for root in scene["nodes"]:
            visit(root, np.eye(4))
        return world

    def height(self):
        world = self.matrices()
        bottom, top = math.inf, -math.inf
        for index, matrix in world.items():
            node = self.model["nodes"][index]
            if "mesh" not in node:
                continue
            mesh = self.model["meshes"][node["mesh"]]
            if any(node.get("weights", mesh.get("weights", []))):
                raise ValueError("表情の初期値を0にしたVRMを指定してください")
            for primitive in mesh["primitives"]:
                attrs = primitive["attributes"]
                positions = self.accessor(attrs["POSITION"])
                points = np.column_stack([positions, np.ones(len(positions))])
                if "skin" in node:
                    skin = self.model["skins"][node["skin"]]
                    joints = np.array([world[joint] for joint in skin["joints"]])
                    if "inverseBindMatrices" in skin:
                        inverse = self.accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4)
                        joints = joints @ inverse.transpose(0, 2, 1)
                    sets = [key[7:] for key in attrs if key.startswith("JOINTS_")]
                    weighted = np.zeros(len(positions))
                    totals = np.zeros(len(positions))
                    for suffix in sets:
                        indices = self.accessor(attrs[f"JOINTS_{suffix}"])
                        weights = self.accessor(attrs[f"WEIGHTS_{suffix}"])
                        entry = self.model["accessors"][attrs[f"WEIGHTS_{suffix}"]]
                        if entry.get("normalized") and np.issubdtype(weights.dtype, np.integer):
                            weights = weights / np.iinfo(weights.dtype).max
                        weighted += np.einsum("nk,nki,ni->n", weights, joints[indices, 1, :], points)
                        totals += weights.sum(axis=1)
                    y = np.divide(weighted, totals, out=points @ matrix[1], where=totals > 0)
                else:
                    y = points @ matrix[1]
                bottom = min(bottom, float(y.min()))
                top = max(top, float(y.max()))
        height = top - bottom
        if not math.isfinite(height) or height <= 0:
            raise ValueError("VRMの高さを測れませんでした")
        return height

    def scale(self, factor):
        indices = set()
        for mesh in self.model["meshes"]:
            for primitive in mesh["primitives"]:
                indices.add(primitive["attributes"]["POSITION"])
                indices.update(target["POSITION"] for target in primitive.get("targets", [])
                               if "POSITION" in target)
        for index in indices:
            data = self.accessor(index)
            if data.dtype.kind != "f":
                raise ValueError("頂点が量子化されているVRMには対応していません")
            data *= factor
            entry = self.model["accessors"][index]
            entry["min"] = data.min(axis=0).tolist()
            entry["max"] = data.max(axis=0).tolist()
        for index in {skin["inverseBindMatrices"] for skin in self.model.get("skins", [])
                      if "inverseBindMatrices" in skin}:
            self.accessor(index)[:, 12:15] *= factor
        for node in self.model["nodes"]:
            if "matrix" in node:
                node["matrix"][12:15] = [value * factor for value in node["matrix"][12:15]]
            if "translation" in node:
                node["translation"] = [value * factor for value in node["translation"]]
        offset = self.vrm.get("firstPerson", {}).get("firstPersonBoneOffset", {})
        for axis in offset:
            offset[axis] *= factor

    def write(self, destination):
        metadata = json.dumps(self.model, ensure_ascii=False, separators=(",", ":")).encode()
        metadata += b" " * (-len(metadata) % 4)
        binary = bytes(self.buffer)
        binary += b"\0" * (-len(binary) % 4)
        with destination.open("xb") as output:
            output.write(struct.pack("<4sII", b"glTF", 2, 28 + len(metadata) + len(binary)))
            output.write(struct.pack("<I4s", len(metadata), b"JSON"))
            output.write(metadata)
            output.write(struct.pack("<I4s", len(binary), b"BIN\0"))
            output.write(binary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("target_cm", type=float)
    args = parser.parse_args()
    if not math.isfinite(args.target_cm) or args.target_cm <= 0:
        parser.error("目標身長には正の数値を指定してください")
    if not args.input.is_file():
        raise ValueError(f"VRMファイルが見つかりません: {args.input}")
    if args.output.exists():
        raise ValueError(f"保存先が既にあります: {args.output}")
    avatar = Avatar(args.input.read_bytes())
    target = args.target_cm / 100
    original = avatar.height()
    avatar.scale(target / original)
    actual = avatar.height()
    if not math.isclose(actual, target, rel_tol=1e-5):
        raise ValueError("補正後の高さを検証できませんでした")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    avatar.write(args.output)
    print(f"VRM身長: {original*100:.2f} cm → {actual*100:.2f} cm")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, struct.error) as exc:
        raise SystemExit(str(exc)) from exc

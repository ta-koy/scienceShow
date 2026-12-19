import json
from pathlib import Path
import struct
import tempfile
import unittest
from zipfile import ZipFile

import normalize_vrm
import scan_to_avatar


class PipelineTests(unittest.TestCase):
    def test_capture_photos_skips_generated_images(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            for name in ("a.jpg", "b.JPEG", "c.png", "d.tif", "notes.txt",
                         "mesh_Model_5_diffuse.jpeg", "mesh_Model.png"):
                (folder / name).write_bytes(b"x")
            self.assertEqual([path.name for path in scan_to_avatar.capture_photos(folder, "*")],
                             ["a.jpg", "b.JPEG", "c.png", "d.tif"])
            self.assertEqual([path.name for path in scan_to_avatar.capture_photos(folder, "*.png")],
                             ["c.png"])

    def test_package_creates_archive_and_rejects_invalid_input(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            obj, mtl, texture = folder / "mesh.obj", folder / "mesh.mtl", folder / "tex.png"
            obj.write_text("mtllib mesh.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", encoding="utf-8")
            mtl.write_text("newmtl m\nmap_Kd tex.png\n", encoding="utf-8")
            texture.write_bytes(b"x")
            archive = folder / "mixamo.zip"
            scan_to_avatar.package(obj, archive)
            with ZipFile(archive) as result:
                self.assertEqual(result.namelist(), ["mesh.obj", "mesh.mtl", "tex.png"])
            with self.assertRaisesRegex(ValueError, "保存先が既にあります"):
                scan_to_avatar.package(obj, archive)
            obj.write_text("mtllib mesh.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nf 1 2 3 4\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "三角形の面"):
                scan_to_avatar.package(obj, folder / "quad.zip")

    def test_mesh_vertical_extent_and_template_errors(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            obj = folder / "mesh.obj"
            obj.write_text("v 0 0 10\nv 0 0 30\nv 0 0 20\n", encoding="utf-8")
            self.assertAlmostEqual(scan_to_avatar.mesh_vertical_extent(obj), 20.0)
            with self.assertRaisesRegex(ValueError, "テンプレートが見つかりません"):
                scan_to_avatar.export_obj(lambda *args: None, folder / "p.rsproj", obj, folder / "missing.rsInfo")

    def test_normalize_write_pads_chunks_to_four_bytes(self):
        model = {"asset": {"version": "2.0"}, "extensions": {"VRM": {"specVersion": "0.0"}}}
        metadata = json.dumps(model).encode()
        metadata += b" " * (-len(metadata) % 4)
        payload = b"abc"
        data = (struct.pack("<4sII", b"glTF", 2, 28 + len(metadata) + len(payload))
                + struct.pack("<I4s", len(metadata), b"JSON") + metadata
                + struct.pack("<I4s", len(payload), b"BIN\0") + payload)
        avatar = normalize_vrm.Avatar(data)
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "nested" / "avatar.vrm"
            destination.parent.mkdir()
            avatar.write(destination)
            output = destination.read_bytes()
            json_length = struct.unpack_from("<I", output, 12)[0]
            binary_length, binary_tag = struct.unpack_from("<I4s", output, 20 + json_length)
            self.assertEqual(struct.unpack_from("<I", output, 8)[0], len(output))
            self.assertEqual(json_length % 4, 0)
            self.assertEqual(binary_tag, b"BIN\0")
            self.assertEqual(binary_length % 4, 0)
            self.assertEqual(bytes(normalize_vrm.Avatar(output).buffer), b"abc\0")
        with self.assertRaisesRegex(ValueError, "GLB 2形式"):
            normalize_vrm.Avatar(b"glTF")


if __name__ == "__main__":
    unittest.main()

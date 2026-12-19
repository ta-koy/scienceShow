import argparse
import math
import os
from pathlib import Path
import re
from shutil import rmtree, which
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
TEMPLATE = ROOT / "config/realityscan-obj.xml"
MODEL = "Avatar70k"
PREVIEW = "AdjustmentPreview"
MAX_VERTICES = 70000
TARGET_VERTICES = 69500
# RealityScan 2.2 can return these during shutdown after saving valid output.
SHUTDOWN_ERRORS = {3, 0xC0000374}
PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}


def find_realityscan():
    custom = os.environ.get("REALITYSCAN_EXE")
    if custom:
        path = Path(custom).expanduser()
        if path.is_file():
            return path.resolve()
        raise ValueError(f"REALITYSCAN_EXE のファイルが見つかりません: {path}")
    on_path = which("RealityScan.exe")
    if on_path:
        return Path(on_path).resolve()
    roots = [Path(folder) for name in ("ProgramW6432", "ProgramFiles", "LOCALAPPDATA")
             if (folder := os.environ.get(name))]
    roots.append(Path.home())
    candidates = [path for folder in roots for path in
                  sorted((folder / "Epic Games").glob("RealityScan*/RealityScan.exe"), reverse=True)]
    executable = next((path for path in candidates if path.is_file()), None)
    if executable is None:
        raise ValueError("RealityScan.exe が見つかりません。REALITYSCAN_EXE または --realityscan で指定してください。")
    return executable


def close_realityscan(executable=None):
    script = ROOT / "axis-editor/close-realityscan.ps1"
    arguments = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                 "-File", str(script)]
    if executable:
        arguments.extend(("-ExecutableName", Path(executable).stem))
    result = subprocess.run(arguments, creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        raise ValueError("RealityScanが終了しませんでした。保存確認や実行中の処理を確認してから再開してください。")


def realityscan(executable, *commands):
    executable = executable or find_realityscan()
    close_realityscan(executable)
    startup = None
    if any(command in commands for command in (
        "-align", "-calculatePreviewModel", "-calculateNormalModel", "-simplify",
        "-calculateTexture", "-cutByBox",
    )):
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = 1  # SW_SHOWNORMAL
    arguments = [str(executable), *map(str, commands)]
    with subprocess.Popen(arguments, startupinfo=startup) as process:
        quit_seen = False
        while True:
            try:
                code = process.wait(timeout=10)
                break
            except subprocess.TimeoutExpired:
                if not commands or commands[-1] != "-quit":
                    continue
                try:
                    with (Path(tempfile.gettempdir()) / "RealityScan.log").open("rb") as log:
                        owns_log = f"process {process.pid}.".encode() in log.read(1024)
                        log.seek(max(0, log.seek(0, os.SEEK_END) - 4096))
                        quitting = owns_log and log.read().rstrip().endswith(b"Executing command 'quit'")
                except OSError:
                    quitting = False
                if quitting and quit_seen:
                    process.terminate()
                    process.wait()
                    # Callers validate the saved project or exported file after this exit.
                    code = 3
                    break
                quit_seen = quitting
        if code:
            raise subprocess.CalledProcessError(code, arguments)


def validate_project(project, textured=False, model_name=None):
    def contains_data(element):
        name = element.get("fileName")
        if not name:
            return False
        asset = project.parent / name
        return asset.is_file() and asset.stat().st_size > 0

    try:
        root = ET.parse(project).getroot()
    except (OSError, ET.ParseError) as exc:
        raise ValueError(f"RealityScanプロジェクトを読み込めません: {project}") from exc
    if not any(contains_data(component) for component in root.findall("./reconstructions/component")):
        raise ValueError(f"点群データが保存されていません: {project}")
    if model_name and not any(
        model.get("name") == model_name and contains_data(model)
        for model in root.findall("./reconstructions/component/model")
    ):
        raise ValueError(f"調整用のメッシュが保存されていません: {project}")
    if textured and not any(
        model.get("name") == MODEL and contains_data(model)
        and any(layer.get("inputLayer") for layer in model.findall("./textures/textureLayer"))
        for model in root.findall("./reconstructions/component/model")
    ):
        raise ValueError(f"テクスチャ付きの {MODEL} を確認できません: {project}")


def save_project(run, project, *commands, textured=False, model_name=None):
    failure = None
    try:
        run(*commands, "-save", project)
    except subprocess.CalledProcessError as exc:
        if (exc.returncode & 0xFFFFFFFF) not in SHUTDOWN_ERRORS:
            raise
        failure = exc
    try:
        validate_project(project, textured, model_name)
    except ValueError as exc:
        if failure is not None:
            raise exc from failure
        raise
    if failure is not None:
        print(f"RealityScanの終了コードは {failure.returncode} でした。保存したプロジェクトを検証して続行します。")


def package(obj, archive):
    def references(path, directive):
        pattern = re.compile(rf"^{directive}\s+(.+)$")
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            match = pattern.match(line.strip())
            if match:
                name = match[1].strip()
                if Path(name).name != name or "/" in name or "\\" in name:
                    raise ValueError(f"同じフォルダ内のファイル参照が必要です: {name}")
                yield name

    materials = list(dict.fromkeys(references(obj, "mtllib")))
    if len(materials) != 1:
        raise ValueError("OBJにMTLが1つ必要です")
    mtl = obj.parent / materials[0]
    textures = list(dict.fromkeys(references(mtl, "map_Kd")))
    if len(textures) != 1:
        raise ValueError("MTLに拡散テクスチャが1つ必要です")
    texture = obj.parent / textures[0]
    for path in (obj, mtl, texture):
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f"ファイルが見つからないか空です: {path}")
    lines = obj.read_text(encoding="utf-8-sig").splitlines()
    vertex_count = sum(line.lstrip().startswith(("v ", "v\t")) for line in lines)
    if not 0 < vertex_count <= MAX_VERTICES:
        raise ValueError(f"書き出すモデル全体は {MAX_VERTICES:,} 頂点以下にしてください（現在 {vertex_count:,} 頂点）")
    faces = [line.split() for line in lines if line.lstrip().startswith(("f ", "f\t"))]
    if not faces or any(len(face) != 4 for face in faces):
        raise ValueError("OBJには三角形の面が必要です")
    if archive.exists():
        raise ValueError(f"保存先が既にあります: {archive}")
    archive.parent.mkdir(parents=True, exist_ok=True)
    try:
        with ZipFile(archive, "x", ZIP_DEFLATED) as output:
            for path in (obj, mtl, texture):
                output.write(path, path.name)
    except BaseException:
        archive.unlink(missing_ok=True)
        raise
    print(f"{len(faces):,} 三角形 / {archive}")


def capture_photos(images, pattern=None):
    return sorted(path for path in images.glob(pattern or "*")
                  if path.is_file() and path.suffix.lower() in PHOTO_EXTENSIONS
                  and not re.search(r"_diffuse\.|^mesh_", path.name, re.I))


def export_obj(run, project, obj, template, scale=1, y_up=False, geometry_only=False):
    if not template.is_file():
        raise ValueError(f"テンプレートが見つかりません: {template}")
    try:
        source = ET.fromstring("<Settings>" + template.read_text(encoding="utf-8-sig") + "</Settings>")
    except ET.ParseError as exc:
        raise ValueError(f"テンプレートのXMLを読み込めません: {template}") from exc
    settings = source.find("ModelExport")
    if settings is None or not settings.get("formatAndVersionUID", "").startswith("obj "):
        raise ValueError("RealityScanのOBJエクスポート設定が必要です")
    settings.set("settingsScale", " ".join([format(scale, ".15g")] * 3))
    if y_up or geometry_only:
        settings.set("exportCoordinateSystemType", "0")
        settings.set("settingsRotation", "-90 0 0" if y_up else "0 0 0")
        settings.set("settingsAnchor", "0 0 0")
    settings.set("exportToOneTexture", "1")
    settings.set("exportInfoFile", "0")
    if geometry_only:
        settings.set("exportedLayerCount", "0")
        for child in list(settings):
            if child.tag.startswith("Layer"):
                settings.remove(child)
    with tempfile.TemporaryDirectory() as temporary:
        params = Path(temporary) / "export.xml"
        ET.ElementTree(settings).write(params, encoding="utf-8", xml_declaration=True)
        try:
            run("-load", project, "-exportModel", MODEL, obj, params)
        except subprocess.CalledProcessError as exc:
            if (exc.returncode & 0xFFFFFFFF) not in SHUTDOWN_ERRORS or not obj.is_file():
                raise


def simplify_near_vertex_limit(run, source, work):
    triangle_target = 137000
    best_project = None
    best_count = 0
    for attempt in range(4):
        print(f"@processing RealityScanで頂点数を調整しています（候補 {attempt + 1}）。", flush=True)
        candidate = work / f"simplified-{attempt}.rsproj"
        save_project(run, candidate, "-load", source, "-selectModel", "DenseSource",
                     "-simplify", triangle_target, "-renameSelectedModel", MODEL, model_name=MODEL)
        obj = work / f"simplified-{attempt}.obj"
        export_obj(run, candidate, obj, TEMPLATE, geometry_only=True)
        with obj.open(encoding="utf-8-sig") as mesh:
            count = sum(line.startswith(("v ", "v\t")) for line in mesh)
        print(f"簡略化候補: {count:,} 頂点", flush=True)
        if not count:
            raise ValueError("簡略化したメッシュの頂点を読み取れません")
        if best_count < count <= MAX_VERTICES:
            best_project, best_count = candidate, count
        if TARGET_VERTICES - 300 <= count <= MAX_VERTICES or (attempt and count == previous_count):
            break
        previous_count = count
        triangle_target = max(1, int(triangle_target * (TARGET_VERTICES - 100) / count))
    if best_project is None:
        raise ValueError("7万頂点以下に簡略化できませんでした")
    return best_project


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--realityscan", type=Path)
    stages = parser.add_subparsers(dest="stage", required=True)
    stages.add_parser("close")
    align = stages.add_parser("align")
    align.add_argument("images", type=Path)
    align.add_argument("project", type=Path)
    align.add_argument("--image-pattern", help="撮影画像だけを選ぶグロブ（例: *.jpg）")
    align.add_argument("--initial-region", action="store_true",
                       help="点群の密度から再構成範囲を設定し、床面を範囲に合わせる")
    preview = stages.add_parser("preview")
    preview.add_argument("project", type=Path)
    preview.add_argument("output_project", type=Path)
    copy = stages.add_parser("copy-project")
    copy.add_argument("project", type=Path)
    copy.add_argument("output_project", type=Path)
    build = stages.add_parser("build")
    crop = stages.add_parser("crop")
    crop.add_argument("project", type=Path)
    crop.add_argument("output_project", type=Path)
    crop.add_argument("--region-file", type=Path, required=True)
    build.add_argument("--region-file", type=Path)
    build.add_argument("project", type=Path)
    build.add_argument("output_project", type=Path)
    build.add_argument("--auto-region", action="store_true")
    export = stages.add_parser("export")
    export.add_argument("project", type=Path)
    export.add_argument("output_dir", type=Path)
    export.add_argument("--measured-height", type=float, required=True)
    export.add_argument("--target-height", type=float, default=160)
    export.add_argument("--template", type=Path, default=TEMPLATE)
    export.add_argument("--y-up", action="store_true", help="グリッドの +Z を書き出し先の +Y に変換する")
    pack = stages.add_parser("package")
    pack.add_argument("obj", type=Path)
    pack.add_argument("archive", type=Path)
    args = parser.parse_args()

    def run(*commands):
        realityscan(args.realityscan, *commands, "-quit")

    if args.stage == "close":
        close_realityscan(args.realityscan)
        return

    if args.stage == "package":
        package(args.obj.resolve(), args.archive.resolve())
        return

    project = args.project.resolve()
    if project.suffix.lower() != ".rsproj":
        raise ValueError("プロジェクトの拡張子には .rsproj を指定してください")
    if args.stage != "align" and not project.is_file():
        raise ValueError(f"プロジェクトが見つかりません: {project}")
    if args.stage == "align":
        images = args.images.resolve()
        if not images.is_dir():
            raise ValueError(f"画像フォルダが見つかりません: {images}")
        if project.exists():
            raise ValueError(f"保存先が既にあります: {project}")
        image_commands = ["-addFolder", images]
        if args.image_pattern:
            photos = capture_photos(images, args.image_pattern)
            if not photos:
                raise ValueError(f"撮影画像が見つかりません: {args.image_pattern or images}")
            image_commands = [item for photo in photos for item in ("-add", photo)]
        project.parent.mkdir(parents=True, exist_ok=True)
        region = []
        if args.initial_region:
            region = ["-setReconstructionRegionByDensity", "-setGroundPlaneFromReconstructionRegion"]
        if args.image_pattern:
            command_line = subprocess.list2cmdline(list(map(str, image_commands)))
            if len(command_line.encode("utf-16-le")) // 2 > 31000:
                raise ValueError("写真をより短いパスのフォルダに置いて実行してください")
        save_project(run, project, *image_commands, "-align", "-selectMaximalComponent", *region)
    elif args.stage in {"copy-project", "preview", "build", "crop"}:
        output = args.output_project.resolve()
        if output.suffix.lower() != ".rsproj":
            raise ValueError("保存先の拡張子には .rsproj を指定してください")
        if output.exists():
            raise ValueError(f"保存先が既にあります: {output}")
        output.parent.mkdir(parents=True, exist_ok=True)
        if args.stage == "copy-project":
            save_project(run, output, "-load", project)
            return
        if args.stage == "crop":
            region_path = args.region_file.resolve()
            if ET.parse(region_path).getroot().tag != "ReconstructionRegion":
                raise ValueError(f"再構成範囲のファイルを読み込めません: {region_path}")
            source_name = "AvatarBeforeCrop"
            save_project(run, output, "-load", project, "-selectMaximalComponent",
                         "-selectModel", MODEL, "-renameSelectedModel", source_name,
                         "-setReconstructionRegion", region_path, "-cutByBox", "outer", "false",
                         "-renameSelectedModel", MODEL, "-selectModel", source_name,
                         "-deleteSelectedModel", "-selectModel", MODEL, textured=True)
            return
        if args.stage == "preview":
            save_project(run, output, "-load", project, "-selectMaximalComponent",
                         "-set", "mvsPreviewMeshStrategy=vertexCount",
                         "-set", "mvsPreviewDownscaleFactor=8",
                         "-set", "mvsPreviewMaxVetrexCountInModel=150000",
                         "-calculatePreviewModel", "-renameSelectedModel", PREVIEW, model_name=PREVIEW)
            return
        models = ET.parse(project).findall("./reconstructions/component/model")
        existing_names = {model.get("name") for model in models}
        remove_preview = [command for name in (PREVIEW, MODEL) if name in existing_names
                          for command in ("-selectModel", name, "-deleteSelectedModel")]
        with tempfile.TemporaryDirectory() as temporary:
            prepare = remove_preview
            if args.region_file:
                region_path = args.region_file.resolve()
                if ET.parse(region_path).getroot().tag != "ReconstructionRegion":
                    raise ValueError(f"再構成範囲のファイルを読み込めません: {region_path}")
                prepare = [*remove_preview, "-setReconstructionRegion", region_path]
            elif args.auto_region:
                prepare = [*remove_preview, "-setReconstructionRegionAuto",
                           "-setGroundPlaneFromReconstructionRegion"]
            elif remove_preview:
                saved_region = Path(temporary) / "adjusted.rsbox"
                prepare = ["-exportReconstructionRegion", saved_region, *remove_preview,
                           "-setReconstructionRegion", saved_region]
            work = Path(temporary)
            dense = work / "dense.rsproj"
            print("@processing RealityScanで本番メッシュを再構成しています。", flush=True)
            save_project(run, dense, "-load", project, "-selectMaximalComponent", *prepare,
                         "-calculateNormalModel", "-renameSelectedModel", "DenseSource", model_name="DenseSource")
            candidate = simplify_near_vertex_limit(run, dense, work)
            print("@processing RealityScanでテクスチャを生成してプロジェクトを保存しています。", flush=True)
            save_project(run, output, "-load", candidate, "-selectModel", "DenseSource", "-deleteSelectedModel",
                         "-selectModel", MODEL, "-calculateTexture", textured=True)
    else:
        for height in (args.measured_height, args.target_height):
            if not math.isfinite(height) or height <= 0:
                raise ValueError("高さには正の有限値を指定してください")
        scale = args.target_height / args.measured_height
        if not math.isfinite(scale) or scale <= 0:
            raise ValueError("倍率が範囲外です")
        print(f"Scene transformation: {scale:.15g} ×", flush=True)
        output = args.output_dir.resolve()
        if output.exists():
            raise ValueError(f"保存先が既にあります: {output}")
        output.mkdir(parents=True, exist_ok=False)
        obj = output / "avatar.obj"
        try:
            export_obj(run, project, obj, args.template, scale, args.y_up)
            package(obj, output / "mixamo.zip")
        except BaseException:
            rmtree(output, ignore_errors=True)
            raise


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        raise SystemExit(f"RealityScan が終了コード {exc.returncode} を返しました。") from exc
    except (OSError, ValueError, ET.ParseError) as exc:
        raise SystemExit(str(exc)) from exc

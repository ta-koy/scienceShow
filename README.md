# scienceShow

撮影した写真から、RealityScanなどを使ってVRMを作成するWindows用ツールです。このリポジトリには撮影素材や生成物は含まれていません。

WORKFLOW→Images / Folder　　画像読み込み
ALIGNMENT→AlignImages　　点群データ
TOOLS→Set Ground Plane　　軸合わせ
TOOLS→Set Reconstruction Region　　生成範囲の指定
MESH & COLOR→Normal Detail　メッシュ出力
TOOLS→Simplify　７万三角メッシュに削減（Target triangle countの項目）
MESH & COLOR→Texture　テクスチャ出力
TOOLS→Define Distance　高さを測る（足先から頭頂部）
TOOLS→MOdel & Point Cloud　ファイル生成
→Scene transformationの項目を目標身長/測定した高さの値に設定

出力したファイル3つをzipにする
mixamo(https://www.mixamo.com/#/)にzipを投げる
顎、手首、肘、膝、股の位置を合わせ、T-Poseで出力
出力されたFBXをコンバータ（https://shapeweld.com/ja/tools/fbx-to-vrm）でVRMに変換


目標身長/リアリティスキャンの高さ
160/13

12.3倍
## セットアップ（Windows）

Windowsに RealityScan Desktop、Python 3.10以降、Node.js 22.12以降、EdgeまたはChromeをインストールします。取得したリポジトリのルートで、以下を実行します。撮影画像と出力先は利用者が指定します。

```powershell
python -m pip install -r requirements.txt
npm --prefix axis-editor ci
.\Start-Avatar.cmd
```

RealityScanを標準以外の場所にインストールした場合は、起動前に `$env:REALITYSCAN_EXE = 'D:\Apps\RealityScan\RealityScan.exe'` のように設定します。コマンドラインでは `--realityscan` でも指定できます。

## 自動化スクリプト（Windows）

Python 3.10 以降と RealityScan Desktop を使用します。PowerShell でこのフォルダを開いて実行します。

```powershell
python scan_to_avatar.py align "D:/captures/session" output/run/aligned.rsproj --image-pattern "*.jpg" --initial-region
# RealityScanで床面と範囲を調整し、プロジェクトと範囲ファイルを保存
python scan_to_avatar.py build output/run/aligned.rsproj output/run/mesh.rsproj --region-file output/run/adjusted.rsbox
python scan_to_avatar.py export output/run/mesh.rsproj output/run/export --measured-height 13 --target-height 160
```

1. `align` は画像を整列し、最大コンポーネントを保存します。上の例では `*.jpg` で撮影画像を選びます。撮影画像だけのフォルダなら `--image-pattern` は省略できます。RealityScanで `aligned.rsproj` を開き、床面を調整してプロジェクトを保存します。人物を囲む再構成範囲を設定し、`adjusted.rsbox` として書き出してから、生成コマンドに渡します。
2. `build` は Normal Detail、約69,500頂点への簡略化、テクスチャ生成を実行します。書き出しの上限は70,000頂点です。範囲を自動設定する場合は `--auto-region` を指定できます。自動範囲には背景が含まれることがあるため、人物用には上記の手順で床面と範囲を確認します。
3. `mesh.rsproj` の `Avatar70k` で足先から頭頂までを Define Distance で測り、その値を `--measured-height` に渡します。例の `160 / 13` は約 `12.3076923077` 倍です。スクリプトは丸め前の比率を Scene Transformation のX・Y・Zに適用し、OBJ・MTL・テクスチャの3ファイルを `mixamo.zip` にまとめます。標準の出力設定は `config/realityscan-obj.xml` に同梱しています。別の設定は `--template` で指定できます。
4. [Mixamo](https://www.mixamo.com/#/) に `mixamo.zip` をアップロードし、顎・手首・肘・膝・股にマーカーを置きます。リグ生成後、T-Poseを選び、スキン付きのFBX Binaryをダウンロードします。
5. [Shapeweld](https://shapeweld.com/ja/tools/fbx-to-vrm) にFBXを渡し、VRMを保存します。

RealityScanの実行ファイルを個別に指定する場合は、サブコマンドの前に `--realityscan "C:/path/to/RealityScan.exe"` を追加します。再実行時は新しい出力パスを指定してください。既存OBJからZIPだけを作る場合は以下を実行します。OBJに適用済みの倍率はそのままです。

```powershell
python scan_to_avatar.py package "D:/models/avatar.obj" output/run/existing-mixamo.zip
```

## 3Dモデルの軸合わせアプリ

RealityScanのエクスポート後、Mixamoにアップロードする前に使います。Node.js 20.19以降または22.12以降と、WebGL対応のブラウザーが必要です。

```powershell
cd axis-editor
npm ci
npm run dev
```

ブラウザーで http://127.0.0.1:5173/ を開きます。

1. 「ZIPを開く」でOBJ・MTL・テクスチャが入ったZIPを選びます。
2. 3Dモデルをドラッグして回し、顔と体が真正面に見える角度で「今の視点を正面にする」を押します。横や上から確認し、必要に応じて前後・左右の傾きを数値で微調整します。
3. 「Mixamo用ZIPを保存」を押します。出力の上方向は +Y、正面は +Z です。「モデルの下端を床に合わせる」をオンにすると、回転後のメッシュの最下点が Y=0 になります。背景や床がメッシュに含まれる場合は、RealityScanで対象を切り出してから調整してください。

アップロードしたZIPの処理と保存はブラウザー内で行います。回転と床への移動はOBJの座標に反映され、テクスチャもZIPに入ります。身長の倍率はRealityScan側の書き出しで設定します。

## 写真からVRMまでをまとめて実行

Windows、RealityScan、Microsoft Edge、PythonとNumPy、Node.js 22.12以降を使用します。初回セットアップは以下です。

```powershell
python -m pip install -r requirements.txt
cd axis-editor
npm ci
```

写真から開始する例です。パスは `axis-editor` からの相対パスです。

```powershell
npm run workflow -- --images "D:/captures/session" --image-pattern "*.jpg" --output ../output/run1 --target-height 160
```

処理が止まる箇所だけ操作します。

1. **床面と再構成範囲**をRealityScanで調整し、プロジェクトを保存してからPowerShellでEnterを押します。次の起動前に、開いているRealityScanは通常終了します。保存確認が出た場合は、そこで対応してください。
2. **RealityScanで正面合わせと身長測定**を行います。Set Ground Plane で頭を +Z、顔を -Y に向け、F4（Define Distance）で靴底と頭頂を測ります。保存してから、表示された距離の数値をPowerShellに入力します。Windowsアプリから開始した場合は、アプリの距離欄に入力して「次へ進む」を押します。書き出し時に上方向を +Y、正面を +Z に変換します。
3. **Mixamoのマーカー配置とリグ確認**を行います。表示されたZIPをアップロードし、Tポーズの FBX Binary を With Skin でダウンロードします。PowerShellではダウンロードしたFBXのパスを入力します。Windowsアプリでは「FBXを選ぶ」を押します。
4. **Shapeweldで変換**します。表示されたFBXをアップロードし、ダウンロードしたVRMのパスをPowerShellに入力します。Windowsアプリでは「VRMを選ぶ」を押します。

画像整列、メッシュ生成、簡略化、テクスチャ生成、倍率の適用、ZIP生成、最終VRMの身長補正はスクリプトが行います。完成ファイルは `output/run1/avatar.vrm` です。最終補正はShapeweldが出力する静止ポーズのVRM 0.xを想定しています。PowerShellからChromeを使う場合は `--browser chrome` を指定します。既定はEdgeです。

途中で止まった場合は同じコマンドか、`npm run workflow -- --output ../output/run1` で再開できます。条件を変える場合は新しい出力フォルダを使います。既存ZIP・FBX・VRMから進める場合は `--images` の代わりに `--from-zip`、`--from-fbx`、`--from-vrm` のいずれかを使います。ZIPから始める場合は、正面と上下を調整済みのMixamo用ZIPを指定します。Mixamoを開く前に終了する場合は、画像またはZIPから開始し `--until-axis` を追加します。

## Windowsアプリから実行

`Start-Avatar.cmd` をダブルクリックすると「写真からVRM」が開きます。初回はアプリの実行環境を取得するため、起動まで少し時間がかかります。Node.js 22.12以降、PythonとNumPy、RealityScan、Edgeは前項と共通です。

1. **写真フォルダをアプリにドラッグ＆ドロップ**します。直下の画像の枚数が表示され、自動で出力先が設定されます。
2. 目標身長と出力先を確認して **「処理を開始」** を押します。画面の案内に沿ってRealityScan、身長測定、軸合わせ、Mixamoの確認を行います。
3. 完成後は **「完成ファイルを表示」** で `avatar.vrm` を開けます。処理中に **「処理を中止」** を押すと実行を止められます。RealityScanで保存していない調整は失われるため、必要なら作業フォルダから工程を選んで再開してください。

出力フォルダをドロップすると、その作業を途中から再開できます。既存のZIP、FBX、VRMも直接ドロップできます。元の写真をコピーまたは移動する操作は不要です。

「Mixamo・Shapeweldで使うブラウザー」からEdgeまたはChromeを選べます。選んだブラウザーの普段のプロファイルで開きます。MixamoやShapeweldを開いた後でも、アプリで選択を切り替えると、そのページを選び直したブラウザーで開けます。「アップロードするファイルを表示」で対象のZIPまたはFBXを確認できます。

MixamoとShapeweldの工程では、選んだブラウザーでサイトを開き、アップロードするZIPまたはFBXをエクスプローラーで選択します。選択されたファイルをブラウザーのアップロード欄にドラッグしてください。

「処理の進捗」の7つのボタンから、必要なファイルが揃った工程を選んで実行できます。確認画面や保存済みの作業フォルダから工程を選び直した場合、以前の成果物は作業フォルダに残り、選んだ工程から処理を進めます。

### RealityScanの確認画面

2番目の工程では点群で床面と大まかな範囲を決めます。3番目でメッシュとテクスチャを一度生成し、4番目ではそのメッシュを開いて床面と範囲を微調整します。次へ進むと既存のテクスチャを使ったままメッシュを切り抜きます。書き出すモデル全体は7万頂点以下です。

RealityScanのウィンドウ配置によって調整ハンドルが表示されなかったときは、3Dビューで再構成ボックスの縁をクリックします。既に開いているプロジェクトで点群の密度から合わせる場合は、MESH & COLOR の Set Reconstruction Region メニューから Set Region by Point Density を選び、SCENE 3D / TOOLS の Set Ground Plane メニューから Set Ground by Reconstruction Region を選びます。

身長測定と正面合わせでは、生成したメッシュをRealityScanで開きます。測定後は表示された距離の数値を「写真からVRM」に入力します。ブラウザーはMixamoとShapeweldの工程で使います。

点群での範囲調整は `region-adjustment.rsproj`、メッシュでの微調整は `mesh-region-adjustment.rsproj`、切り抜いた結果は `mesh-refined.rsproj` に保存します。正面合わせは `axis-adjustment.rsproj` に保存します。工程ボタンからやり直すと、調整プロジェクトにも別名が付きます。

RealityScanの範囲指定は `1+2+2` レイアウトの4つの3Dsを使います。左上は自由視点、右上は正面からの平行投影、左下は側面、右下は真上です。各枠を3DsにしたレイアウトはRealityScanを通常終了すると保存されます。「写真からVRM」から範囲指定を開くと、このレイアウトで視点を初期化します。

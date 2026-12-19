# scienceShow

撮影した写真から、RealityScan・Mixamo・Shapeweldを使ってVRMを作るWindows用ツールです。メッシュの表示と調整はRealityScanで行います。撮影画像は各自で用意してください。

## セットアップ

Windowsに **RealityScan Desktop、Python 3.10以上、Node.js 22.12以上、EdgeまたはChrome** をインストールします。GitHubから取得したフォルダでPowerShellを開き、以下を実行します。

```powershell
python -m pip install -r requirements.txt
npm --prefix axis-editor ci
.\Start-Avatar.cmd
```

RealityScanが見つからない場合は、アプリを起動する前に `$env:REALITYSCAN_EXE = 'D:\Apps\RealityScan\RealityScan.exe'` のように実際のパスを指定してください。

## 写真からVRMを作る

「写真からVRM」に写真フォルダをドロップし、**目標身長（cm）**、保存先、ブラウザーを確認して **「処理を開始」** を押します。

1. **写真の整列** — RealityScanが画像を整列し、点群を作ります。
2. **床面と再構成範囲（点群）** — 床面と人物を囲む大まかな範囲を調整し、RealityScanを開いたまま「次へ進む」を押します。
3. **メッシュとテクスチャの生成** — 決めた範囲から本番メッシュとテクスチャを生成します。書き出すOBJの上限は7万頂点です。
4. **床面と再構成範囲（メッシュで微調整）** — 生成済みメッシュを見ながら範囲を詰めます。「次へ進む」と既存のテクスチャを使ったまま切り抜きます。
5. **身長の測定と正面合わせ** — 正面を合わせ、**Define Distance（F4）** で靴底から頭頂までを測ります。RealityScanを開いたまま、測定値をアプリに入力します。OBJ出力の倍率は **目標身長 ÷ 測定値** です。
6. **Mixamoでリグを設定** — エクスプローラーで選択されたZIPをMixamoにアップロードします。顎・手首・肘・膝・股を合わせ、**T-Pose、With Skin、FBX Binary** でダウンロードし、アプリでFBXを選びます。
7. **VRMに変換・身長を補正** — 選択されたFBXをShapeweldにアップロードします。ダウンロードしたVRMをアプリで選ぶと、目標身長に補正した `avatar.vrm` が作業フォルダに保存されます。

点群の代わりにメッシュの面を見たいときは、RealityScanの **SCENE 3D → VIEW → Solid** を選びます。MixamoとShapeweldのアップロードはブラウザーで行います。

## 途中から再開する

作業フォルダをアプリにドロップして **「処理を再開」** を押します。特定の工程をやり直すには、進捗欄の工程ボタンを選びます。調整済みZIP、リグ付きFBX、変換済みVRMからも開始できます。

ターミナルから使う場合は、`npm --prefix axis-editor run workflow -- --help` で引数を確認できます。

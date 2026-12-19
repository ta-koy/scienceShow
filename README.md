# IMG2VRM

※AI作成アプリ

撮影した写真から、RealityScan・Mixamo・Shapeweldを使ってVRMを作るWindows用ツールです。メッシュの表示と調整はRealityScanで行います。撮影画像は各自で用意してください。

## セットアップ

1. Windowsに **RealityScan Desktop、Python 3.10以上、Node.js 22.12以上、EdgeまたはChrome** を用意します。PowerShellで `python --version` と `node --version` が実行できることを確認してください。
2. [GitHubからZIPをダウンロード](https://github.com/ta-koy/scienceShow/archive/refs/heads/main.zip)して展開します。
3. 展開したフォルダ内の **Start-Avatar.cmd** をダブルクリックします。初回はElectronと、必要に応じてPythonの依存パッケージをインストールするため、インターネット接続が必要です。

2回目以降は、同じファイルかスタートメニューの **IMG2VRM** から起動できます。タスクバーに置くには、スタートメニューのアプリを右クリックして **タスクバーにピン留めする** を選びます。

### 起動できないとき

- `python` や `node` が見つからない場合は、インストール時にPATHへ追加し、PowerShellを開き直してください。
- RealityScanが見つからない場合は、展開したフォルダでPowerShellを開き、実際のパスを指定して起動します。

  ```powershell
  $env:REALITYSCAN_EXE = 'D:\Apps\RealityScan\RealityScan.exe'
  .\Start-Avatar.cmd
  ```

## 写真からVRMを作る

「IMG2VRM」に写真フォルダをドロップし、**目標身長（cm）**、保存先、ブラウザーを確認して **「処理を開始」** を押します。

1. **写真の整列** — RealityScanが画像を整列し、点群を作ります。
2. **範囲指定 #1** — 点群を見ながら床面と大まかな範囲を調整し、RealityScanを開いたまま「次へ進む」を押します。
3. **メッシュとテクスチャの生成** — 決めた範囲から本番メッシュとテクスチャを生成します。書き出すOBJの上限は7万頂点です。
4. **範囲指定 #2** — 生成済みメッシュを見ながら **Set Ground Plane** の矢印で人物を移動し、靴底の高さにある両足の中央をグリッドの原点に合わせます。頭を **+Z**、顔を **-Y** に向け、**Set Reconstruction Region** で範囲を調整します。「次へ進む」と原点と範囲を保存し、既存のテクスチャを使ったまま切り抜きます。
5. **身長の測定** — **Define Distance（F4）** で靴底から頭頂までを測ります。RealityScanを開いたまま、測定値をアプリに入力します。OBJは #2 で設定した原点を基準に出力し、倍率は **目標身長 ÷ 測定値** です。
6. **Mixamo・VRM変換** — 選んだブラウザーでMixamoとShapeweldが同時に開きます。エクスプローラーで選択されたファイルを手動でアップロードします。
   1. MixamoにZIPをアップロードし、顎・手首・肘・膝・股を合わせます。**T-Pose、With Skin、FBX Binary** でダウンロードし、アプリでそのFBXを選びます。
   2. ShapeweldにFBXをアップロードし、ダウンロードしたVRMをアプリで選びます。目標身長に補正した `avatar.vrm` が作業フォルダに保存されます。

点群の代わりにメッシュの面を見たいときは、RealityScanの **SCENE 3D → VIEW → Solid** を選びます。

## 途中から再開する

作業フォルダをアプリにドロップして **「処理を再開」** を押します。特定の工程をやり直すには、進捗欄の工程ボタンを選びます。調整済みZIP、リグ付きFBX、変換済みVRMからも開始できます。

初回セットアップ後にターミナルから使う場合は、`npm --prefix axis-editor run workflow -- --help` で引数を確認できます。

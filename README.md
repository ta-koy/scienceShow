# IMG2VRM

※AI作成アプリ

RealityScanの作業をCLIで自動化し、撮影した写真からVRMアバターを作るWindows用ツールです。範囲・原点・身長はRealityScanで調整し、MixamoとShapeweldへのアップロードはブラウザーで行います。

**[Windows版をダウンロード（IMG2VRM.zip）](https://github.com/ta-koy/scienceShow/releases/latest/download/IMG2VRM.zip)**

## はじめ方

1. **RealityScan Desktop、Python 3.10以上、Node.js 22.12以上、EdgeまたはChrome** を用意します。
2. `IMG2VRM.zip` をすべて展開し、**Start-Avatar.cmd** をダブルクリックします。初回は依存パッケージのインストールにインターネット接続が必要です。
3. アプリに写真フォルダをドロップし、目標身長と保存先を確認して **「処理を開始」** を押します。

2回目以降は、同じファイルかスタートメニューの **IMG2VRM** から起動できます。タスクバーに置くには、スタートメニューのアプリを右クリックして **タスクバーにピン留めする** を選びます。

### 起動できないとき

- `python` や `node` が見つからない場合は、インストール時にPATHへ追加し、PowerShellを開き直してください。
- RealityScanが見つからない場合は、展開したフォルダでPowerShellを開き、実際のパスを指定して起動します。

  ```powershell
  $env:REALITYSCAN_EXE = 'D:\Apps\RealityScan\RealityScan.exe'
  .\Start-Avatar.cmd
  ```

## 写真からVRMを作る

1. **写真の整列** — 写真から点群を作ります。
2. **範囲指定 #1** — 点群を見ながら床面と大まかな範囲を決めます。
3. **メッシュとテクスチャの生成** — 指定範囲からモデルを作ります。OBJは最大7万頂点です。
4. **範囲指定 #2** — 足元の中央を原点に合わせ、人物の向きと切り抜き範囲を調整します。
5. **身長の測定** — **F4** で靴底から頭頂までを測り、数値をアプリに入力します。
6. **Mixamo・VRM変換** — ZIPをMixamoにアップロードし、**T-Pose・With Skin・FBX Binary** で出力します。そのFBXをShapeweldで変換し、VRMをアプリに渡すと `avatar.vrm` が保存されます。

範囲を調整したら、RealityScanを開いたまま **「次へ進む」** を押します。

## 途中から再開する

作業フォルダをアプリにドロップして **「処理を再開」** を押します。特定の工程をやり直すには、進捗欄の工程ボタンを選びます。

初回セットアップ後にターミナルから使う場合は、`npm --prefix axis-editor run workflow -- --help` で引数を確認できます。

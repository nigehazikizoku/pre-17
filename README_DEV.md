# Bump Share 開発・仕様・βテスト・フロント改修ガイド

> ルートの `README.md` は提出用アピールシートのため残しています。開発手順・仕様概要・βテスト方法・フロントデザインの変更方法はこのファイルを参照してください。

---

## 1. フォルダ構成と主要仕様

```text
pre-17/
├── README.md                  # 提出用アピールシート
├── README_DEV.md              # 本ドキュメント（仕様・開発・βテスト・デザイン変更手順）
├── frontend/                  # フロントエンド UI・Vite 起動一式（デザイン改修の主な作業場所）
│   ├── index.html             # HTML ベース・現在の仮スタイル（CSS）
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts         # /ws・/health を中継サーバー(8080)へプロキシ
│   └── src/
│       ├── main.ts            # エントリポイント（UI とバックエンドロジックを合成）
│       ├── ui.ts              # 仮フロントエンド UI（UiModule 実装）
│       ├── ui.stub.ts         # デバッグ用ハリボテ UI
│       └── vite-env.d.ts
└── backend/
    ├── client/src/            # ブラウザ側ロジック（UI からは原則直接触らない）
    │   ├── contracts.ts       # フロント⇔バックエンドの境界契約（UiModule / UiHandlers）
    │   ├── app.ts             # 画面遷移・進行管理オーケストレーター
    │   ├── sensor.ts          # ボタンタップ契機の接続イベント発火・クールダウン・位置情報取得
    │   ├── net.ts             # WebSocket 待機・マッチング・送受信
    │   ├── store.ts           # localStorage 保存（連絡先・プリセット・受信履歴最大50件）
    │   └── link.ts            # URL スキーム検証・サニタイズ（全体拒否・8KB上限）・正規化
    ├── server/                # Node.js WebSocket 中継サーバー（ゼロ永続化・インメモリのみ）
    │   ├── .env.example
    │   ├── package.json
    │   └── src/
    │       ├── index.ts       # 環境変数読込・起動エントリ
    │       └── server.ts      # 同時タップマッチング・厳格検証・中継ロジック
    └── shared/
        └── types.ts           # クライアント・サーバー共通の型定義
```

### 交換モードとペアリング方式の仕様

- **相互交換（`exchange`・主軸）**：両端末が自分の連絡先を選んで待機画面を開き、**タイミングを合わせて手元のボタンを 1 回タップ**することで双方向に連絡先を交換します。
- **片方向（`sender` / `receiver`・サブ機能）**：一方的に送るだけ／受け取るだけの用途も残しています。
- **ペアリング照合条件**：両端末からのタップ通知（`tap:notify`）を受信した中継サーバーが、以下の条件をすべて満たす候補のうち時間差が最小のペアと排他的にセッションを確立します。
  - 役割一致：`exchange` 同士、または `sender` と `receiver`
  - 時間差：デフォルト `500ms` 以内（`MATCH_MAX_TIME_DIFF_MS` で変更可）
  - 近接条件：位置情報距離（デフォルト `50m` 以内）またはプロセス固有ソルトで HMAC-SHA256 ハッシュ化した接続元 IP 一致（設定によりオープンβ許可）
- **権限・操作性**：手元タップボタン方式のため、iPhone / iPad（Safari）での加速度センサー許可操作は不要です（`sensor.requestSensorPermission()` は契約互換のため常に `true` を返します）。
- **連打・二重実行防止**：`sensor.ts` のクールダウン（`500ms`）、`ui.ts` の照合中ボタン無効化、`app.ts` の処理中ガード・世代トークン・マッチング成立時のタップ受付停止により多重発火や状態競合を防ぎます。

### 連絡先・プリセット・端末内保存の仕様

- **入力正規化（`link.ts`）**：
  - `url`：スキーム省略時は `https://` を補完（明示的な `http:` や `javascript:` は救済せず検証へ渡して拒否）
  - `sns`：選択サービス（X / Instagram / GitHub / TikTok / YouTube / LinkedIn / LINE）に応じて `@` 除去・URL エンコードのうえ URL を生成
  - `phone`：空白・ハイフン・括弧を除去して `tel:` を付与
  - `email`：前後空白を除去して `mailto:` を付与
- **送信プリセット（テンプレート）**：連絡先項目の ID を参照する方式で保存します。元の項目を編集すると最新内容が反映され、削除された項目は送信時に自動除外されます。
- **端末内保存（`localStorage`）**：連絡先・プリセット・受信履歴を端末ブラウザ内のみに保存します。受信履歴は最大 **50 件** まで自動保持し、古い履歴から入れ替えます。
- **リンク起動前確認**：受信一覧・受信履歴からリンクを開く際は、ドメイン・URL を確認ダイアログで提示し、承認時のみ `noopener,noreferrer` 付きで新規タブを開きます。

### リンク検証・不正データ混入時の仕様（セキュリティ・多層防御）

受取手の安全を最優先に担保するため、許可スキーム・サイズ・構造を厳格に検査します。

- **許可される形式と上限**
  - スキーム：`https:` / `tel:` / `mailto:` のみ許可（`http:` や `javascript:` 等は拒否）
  - 項目種別：`sns` / `phone` / `email` / `url` のみ許可
  - 件数・文字数・サイズ：1 回の送信あたり `1〜20` 件、URL 最大 `2048` 文字、ラベル最大 `64` 文字、ペイロード全体最大 **8KB（8192 bytes）**（WebSocket フレーム上限 16KB）、制御文字禁止
- **不正項目が混ざった場合の扱い（全体拒否）**
  - 送信・受信ペイロード内に不正な項目が **1 件でも含まれる場合はペイロード全体を拒否（`INVALID_LINK`）** します（不正な項目だけを除外して部分的に受け入れる処理は行いません）。
- **多層防御の検証タイミング（4 段階）**
  1. **登録・編集時（`app.ts` / `link.ts`）**：入力値を正規化（`normalizeInput`）したうえで `validateLink` で検証し、不正値は端末内へ保存させません。
  2. **待機登録前・送信直前（`app.ts` / `link.ts`）**：`onSelectItems` および `handleTap` の送信直前にも `sanitizePayload` を実行します。開発者ツール等で `localStorage` に不正値を直接混入した場合でも、待機登録・ペアリング・送信完了へ進まず `INVALID_LINK` エラーになります。
  3. **中継サーバー（`server.ts`）**：`relayPayload` 内で `validateSharePayload` による厳格検証（8KB 上限・スキーマ・スキーム検査）を行い、不正検知時は相手へ転送せず該当セッションを即座に破棄して `INVALID_LINK` を返します（ゼロ永続化・個人情報/ペイロード/生 IP/座標のログ非出力を維持）。
  4. **受信側クライアント（`app.ts` / `link.ts`）**：`handleReceive` で受信データに対して `sanitizePayload` を実行します。不正を検知した場合は即座に待機・セッションを終了（`cleanupStandby`）し、**受信履歴には一切保存しません**。
- **エラー時の状態表示（`ui.ts`）**
  - 待機画面で `INVALID_LINK` / `STORAGE_FAILED` / `SEND_FAILED` / `DISCONNECTED` が発生した場合は、送信完了状態を解除（`sentCompleted = false`）して待機終了状態（`standbyClosed = true`）へ切り替え、誤って「送信完了」が表示され続けることを防ぎます。
  - `MATCH_TIMEOUT` の場合は待機を継続し、再度タイミングを合わせてタップできます。

### 通信・タイムアウト仕様（`net.ts` / `server.ts`）

- **エンドポイント**：WebSocket `/ws`（環境変数 `VITE_WS_URL` で上書き可能）、ヘルスチェック `GET /health`
- **クライアント側タイムアウト**：接続・待機登録 `5,000ms` / マッチング待機 `3,500ms`（超過時 `MATCH_TIMEOUT`） / 送信完了待機 `5,000ms`（超過時 `SEND_FAILED`）
- **ゼロ永続化（サーバー）**：待機情報・セッションはインメモリ `Map` のみで保持し、転送完了・不正検知・切断・キャンセル・TTL 超過時に即座に破棄します。

---

## 2. βテストの方法

### 前提

- Node.js 20 以上が使えること
- ターミナルを 2 つ（実機テスト時は HTTPS トンネル用に 3 つ）開きます

### Step 1: 中継サーバーを起動する（ターミナル 1）

初回のみ `npm install` が必要です。

```bash
cd backend/server
npm install
npm run dev
```

#### よく使う環境変数オプション（必要に応じて先頭に付けて起動）

```bash
# 時間差の許容を緩める（デフォルト 500ms → 1500ms）＋別回線（5G と Wi-Fi 等）でもテスト可能にする
MATCH_MAX_TIME_DIFF_MS=1500 MATCH_ALLOW_OPEN_BETA=true npm run dev
```

| 環境変数 | デフォルト | 説明 |
| --- | --- | --- |
| `PORT` | `8080` | 中継サーバーの待ち受けポート |
| `MATCH_MAX_TIME_DIFF_MS` | `500` | 同時タップマッチングの許容時間差（ms）。手動で試しやすい目安は `1500〜2500` |
| `MATCH_MAX_DISTANCE_METERS` | `50` | 位置情報による近接判定の許容距離（m） |
| `MATCH_ALLOW_OPEN_BETA` | `false` | `true` にすると別回線かつ位置情報オフでもタイミング一致のみでマッチ可能 |

---

### Step 2: フロントエンドを起動する（ターミナル 2）

```bash
cd frontend
npm install
npm run dev
```

- PC のブラウザ 2 タブで試すだけなら、このまま `http://localhost:5173` を 2 タブで開き、待機画面の接続ボタン（`🤝 タップして交換する` 等）を同時に押せば確認できます。

---

### Step 3: Android / iPad・iPhone 実機で試す（HTTPS トンネル・ターミナル 3）

実機からローカルの開発サーバーへ接続するため（およびブラウザの位置情報取得を利用するため）、HTTPS トンネルで公開します。
`frontend/vite.config.ts` が `/ws` を `127.0.0.1:8080` へプロキシしているため、**ポート `5173` だけ HTTPS で公開**すれば WebSocket も含めて 1 つの URL で動作します。

#### おすすめ：Cloudflare Quick Tunnel（`cloudflared`・アカウント不要）

**初回セットアップ（1 行ずつ実行）**

```bash
mkdir -p ~/.local/bin
```

```bash
curl -L [https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64](https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64) -o ~/.local/bin/cloudflared
```

```bash
chmod +x ~/.local/bin/cloudflared
```

**トンネル起動（毎回実行）**

```bash
~/.local/bin/cloudflared tunnel --url http://localhost:5173
```

ログの中に表示される `https://xxxx-xxxx-xxxx.trycloudflare.com` を Android や iPhone / iPad で開きます（終了は `Ctrl + C`）。

#### 代替手段（予備）

- **`localhost.run`（追加インストール不要・混雑時は接続不可のことあり）**
  ```bash
  ssh -R 80:localhost:5173 nokey@localhost.run
  ```
- **VS Code ポート転送**：「ポート」タブで `5173` を右クリック →「ポートの可視性」→「パブリック」

---

### Step 4: 実機（Android・iPhone / iPad）での操作手順

1. 2 台の端末（Android Chrome / iOS Safari など）で、Step 3 の `https://...` URL を開く。
2. **「✏️ 自分のURL・プリセットを編集」** を開き、送りたい任意の `https://...` URL や SNS・電話番号・メールを登録する（不要な項目は「削除」可能）。
   - よく使う組み合わせがある場合は、同じ画面下の **「⭐ 送信プリセット（URL セット）」** で名前を付けて保存しておくと、交換時にワンタップで呼び出せます。
   - 登録内容は端末のブラウザ内（`localStorage`）に自動保存されます。
3. 両端末で **「🤝 お互いに交換する（1回のタップ）」** → プリセットまたは個別チェックで送る項目を選択 → **「この内容で接続待機へ」** を押す。
4. 両端末が待機画面になったら、タイミングを合わせて **「🤝 タップして交換する」**（片方向時は「📤 タップして送信する」「📥 タップして接続する」）を同時にタップする。
5. 相互に保存した URL が届き、受信リンク画面から確認ダイアログを経てそのまま開ければ成功！

#### 実機テストでつまずきやすいポイント

- **同じ Wi-Fi かどうか**：両端末で位置情報が許可されていれば別回線でもマッチしますが、屋内や位置情報未許可の場合は「同じグローバル IP（＝同じ Wi-Fi）」で近接判定します。別回線で試す場合はサーバー起動時に `MATCH_ALLOW_OPEN_BETA=true` を付けてください。
- **タイミングが合わず `MATCH_TIMEOUT` になる**：デフォルトの許容時間差は `500ms` です。操作に余裕を持たせたい場合は、サーバー起動時に `MATCH_MAX_TIME_DIFF_MS=1500` 等を指定してください。
- **不正データのテストについて**：通常 UI からの入力は登録時に弾かれます。開発者ツール等で `localStorage` に不正値（`http://...` や `javascript:...` 等）を直接混入して送信を試みた場合でも、待機登録前・送信直前の検査で全体拒否（`INVALID_LINK`）となり、待機画面や送信完了には進みません。

---

## 3. タップ検知・クールダウンの調整メモ

ボタン連打による連続発火を防ぐクールダウン時間は **`backend/client/src/sensor.ts`** の先頭定数で調整できます。

```ts
// backend/client/src/sensor.ts
/** ボタン連打による連続発火を防ぐクールダウン時間（ミリ秒） */
const TAP_COOLDOWN_MS = 500;
```

### 調整の目安

- **連打や誤操作による二重発火をより強く抑えたい場合**：`TAP_COOLDOWN_MS` を少し伸ばす（例：`800〜1000`）
- **タイムアウト直後にすぐ再タップしやすくしたい場合**：現状の `500` 前後を維持する
- なお、待機開始時（`startTapDetection`）にブラウザの位置情報を非同期で取得試行し、未許可・失敗時は無音で IP ベース近接判定へフォールバックします。

---

## 4. フロントデザインの変更方法

このプロジェクトは、**バックエンド側ロジック（`backend/client/src/*`）とフロント UI（`frontend/src/ui.ts`）が `UiModule` / `UiHandlers` 契約で完全に分離**されています。

### 疎結合ルール（重要）

- UI ファイル（`frontend/src/ui.ts` 等）から **`backend/client/src/app.ts` や `net.ts` / `sensor.ts` / `store.ts` / `link.ts` を直接 import しないでください**。
- 参照してよいのは次の型定義ファイルだけです：
  - `backend/client/src/contracts.ts`（`UiModule` / `UiHandlers`）
  - `backend/shared/types.ts`（`ContactItem` / `SafeLink` / `ReceivedRecord` / `ErrorCode` 等）
- ユーザーのボタン操作などは、すべて `bindHandlers(handlers)` で受け取った `handlers.on〜(...)` を呼び出します。
- 待機画面のタップボタン押下によるマッチング発火は、`frontend/src/main.ts` から `bindManualTapTrigger(...)` 経由で注入された関数を呼び出すことで、`ui.ts` と `sensor.ts` の直接依存を避けています。

---

### パターン A：今の簡易 UI の見た目・レイアウト・文言を変える（いちばん手軽）

編集するファイルは次の 2 つだけです：

1. **`frontend/index.html`**
   - `<style>...</style>` 内の配色・フォント・余白・アニメーション（`.panel`, `.btn`, `.radar` 等）を自由に変更できます。
   - 外部 CSS ファイル（例：`frontend/src/style.css`）に切り出して `frontend/src/main.ts` から `import './style.css'` する形でも OK です。
2. **`frontend/src/ui.ts`**
   - `render()` 内の各画面（`home`, `roleSelect`, `itemPicker`, `readyToExchange`, `readyToSend`, `waitingReceive`, `receivedLinks`, `editor`, `history`）の DOM 構造や文言・演出を変更できます。

---

### パターン B：React / Vue / Tailwind CSS など別 UI に本格的に差し替える

1. `frontend/` ディレクトリで必要なライブラリを追加します（例：`cd frontend && npm install ...`）。
2. **`backend/client/src/contracts.ts` の `UiModule` インターフェースを満たすオブジェクト**を新しく作成します（例：`frontend/src/myUi.ts`）。
   - `UiModule` が要求するメソッド一覧：
     - `bindHandlers(handlers)`：バックエンド側の操作ハンドラを受け取る
     - `showHome()` / `showRoleSelect()` / `showItemPicker(items, templates)`
     - `showReadyToExchange()` / `showReadyToSend()` / `showWaitingReceive()`
     - `playSendAnimation()` / `playReceiveAnimation()` / `showReceivedLinks(links)`
     - `confirmOpenLink(link)` / `showEditor(items, templates)` / `showHistory(records)` / `showError(error)`
3. **`frontend/src/main.ts`** の `ui:` を差し替えます：
   ```ts
   // frontend/src/main.ts
   const app = createApp({
     link,
     store,
     sensor,
     net,
     ui: myCustomUi, // ← uiBeta から差し替えるだけ！
   });
   ```
   これだけで、マッチング・タップ発火・保存・セキュリティ検証などのロジックを一切壊さずにデザインだけを丸ごと入れ替えられます。

---

### 変更後の確認コマンド

```bash
# フロントエンドの型チェック・ビルド確認
cd frontend
npm run typecheck
npm run build

# サーバー側の型チェック・ビルド確認
cd backend/server
npm run typecheck
npm run build
```
# Bump Share 開発・βテスト・フロント改修ガイド

> ルートの `README.md` は提出用アピールシートのため残しています。開発手順・βテスト方法・フロントデザインの変更方法はこのファイルを参照してください。

---

## 1. フォルダ構成

```text
pre-17/
├── README.md                  # 提出用アピールシート
├── README_DEV.md              # 本ドキュメント（開発・βテスト・デザイン変更手順）
├── frontend/                  # フロントエンド UI・Vite 起動一式（デザイン改修の主な作業場所）
│   ├── index.html             # HTML ベース
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts         # /ws・/health を中継サーバー(8080)へプロキシ
│   └── src/
│       ├── main.ts            # エントリポイント（UI とバックエンドロジックを合成）
│       ├── dial.css           # v2 扇形ダイヤル・SVG・モーダル用スタイル
│       ├── ui.ts              # フロントエンド UI（UiModule 実装）
│       ├── ui.stub.ts         # デバッグ用ハリボテ UI
│       └── vite-env.d.ts
└── backend/
    ├── client/src/            # ブラウザ側ロジック（UI からは原則直接触らない）
    │   ├── contracts.ts       # フロント⇔バックエンドの境界契約（UiModule / UiHandlers）
    │   ├── app.ts             # 画面遷移・進行管理オーケストレーター
    │   ├── sensor.ts          # 加速度センサー接触検知・感度閾値
    │   ├── net.ts             # WebSocket 待機・マッチング・送受信
    │   ├── store.ts           # localStorage 保存（連絡先・受信履歴最大50件）
    │   └── link.ts            # URL スキーム検証・サニタイズ・正規化
    ├── server/                # Node.js WebSocket 中継サーバー（ゼロ永続化・インメモリのみ）
    │   ├── .env.example
    │   ├── package.json
    │   └── src/
    │       ├── index.ts       # 環境変数読込・起動エントリ
    │       └── server.ts      # 同時振動マッチング・中継ロジック
    └── shared/
        └── types.ts           # クライアント・サーバー共通の型定義
```

### 交換モードの仕様
- **プリセット / 単一リンク送信（相互交換・片方向自動判別）**：
  - 送信したいカードを上スワイプして待機します。両方がカードを選んだ場合は **相互交換**、片方が「＋」カードを上スワイプ（受信のみ）した場合は **片方向送受信** として自動的にマッチします。
- **3ステップ操作**：カード上スワイプ（待機） → 「！」ボタン同時押し（マッチング＆確認マーク照合） → 「！」上スワイプ（送信／受信実行）

---

## 2. βテストの方法

### 前提
- Node.js 20 以上が使えること
- ターミナルを 2 つ（スマホ実機テスト時は HTTPS トンネル用に 3 つ）開きます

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
| `MATCH_MAX_TIME_DIFF_MS` | `500` | 同時押し／同時振動マッチングの許容時間差（ms）。テスト時は `1500〜2500` が試しやすい |
| `MATCH_MAX_DISTANCE_METERS` | `50` | 位置情報による近接判定の許容距離（m） |
| `SESSION_TTL_MS` | `60000` | マッチング成立後、確認〜上スワイプ送信までのセッション保持上限（ms） |
| `MATCH_ALLOW_OPEN_BETA` | `false` | `true` にすると別回線かつ位置情報オフでもタイミング一致のみでマッチ可能 |

---

### Step 2: フロントエンドを起動する（ターミナル 2）

```bash
cd frontend
npm install
npm run dev
```

- **PC のブラウザ 2 タブで試す場合**：このまま `http://localhost:5173` を 2 タブで開き、マウスドラッグ（左右でカード選択・上で待機移行／「！」発射）または矢印キー（`←` `→` `↑`）で操作し、両タブの「！」ボタンを同時にクリックすれば確認できます。

---

### Step 3: PC ＋ スマホ（またはスマホ 2 台）実機で試す（HTTPS トンネル・ターミナル 3）

iPhone / iPad（Safari）や Android（Chrome）では **HTTPS 環境でないと加速度センサーが動作しません**。
`frontend/vite.config.ts` が `/ws` を `127.0.0.1:8080` へプロキシしているため、**ポート `5173` だけ HTTPS で公開**すれば WebSocket も含めて 1 つの URL で動作します。

#### おすすめ：Cloudflare Quick Tunnel（`cloudflared`・アカウント不要）

**初回セットアップ（1 行ずつ実行）**
```bash
mkdir -p ~/.local/bin
```
```bash
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o ~/.local/bin/cloudflared
```
```bash
chmod +x ~/.local/bin/cloudflared
```

**トンネル起動（毎回実行）**
```bash
~/.local/bin/cloudflared tunnel --url http://localhost:5173
```

ログの中に表示される `https://xxxx-xxxx-xxxx.trycloudflare.com` をスマホ（および PC）で開きます（終了は `Ctrl + C`）。
※ PC 側は `http://localhost:5173` でも同じ `https://...trycloudflare.com` でも接続できますが、**同じネットワーク判定（IP 一致）にしたい場合は両方とも同じ `trycloudflare.com` URL を開くか、Step 1 で `MATCH_ALLOW_OPEN_BETA=true` を付けて起動**してください。

#### 代替手段（予備）
- **`localhost.run`（追加インストール不要・混雑時は接続不可のことあり）**
  ```bash
  ssh -R 80:localhost:5173 nokey@localhost.run
  ```
- **VS Code ポート転送**：「ポート」タブで `5173` を右クリック →「ポートの可視性」→「パブリック」

---

### Step 4: 新 UI での操作手順（PC・スマホ共通）

1. **両端末（PC とスマホ、またはスマホ 2 台）** で Step 3 の URL を開く。
2. **URL・プリセットを登録する（任意）**：
   - カルーセルを左右にスワイプ／ドラッグして **「＋」カード** を中央に合わせ、**タップ（クリック）** する。
   - 開いたモーダルの **「🔗 URL・連絡先」タブ** で任意の URL や SNS を登録し、必要に応じて **「⭐ プリセット」タブ** で複数リンクの組み合わせを作成・保存する（ブラウザの `localStorage` に保存されます）。
   - ※ 下部の半円ドームを **1 回タップ** すると「プリセットモード ⇄ 単一リンクモード」が切り替わります（単一リンクモードではカードと「！」ボタンが一回り小さくなります）。
3. **待機状態へ移行する（Step A）**：
   - 送りたいプリセット／単一リンクカードを中央に合わせて **上方向にスワイプ（PC は上へドラッグまたは `↑` キー）** する。
   - **受け取るだけ（受信のみ）にしたい場合**は、**「＋」カード** を中央に合わせた状態で **上方向にスワイプ** する。
   - カードが吸い込まれ、下部の半円が丸い **「！」ボタン** に変化する。
   - **★ iPhone / iPad で物理コツンも試す場合**：待機画面上の **「📳 加速度センサーを有効にする」** をタップして許可しておく。
4. **同時押しマッチング＆確認（Step B）**：
   - 両端末が「！」待機画面になったら、タイミングを合わせて **「！」ボタンを同時押し**（または端末同士を軽くコツン）する。
   - マッチングが成立すると確認画面が開き、両端末に **同じ確認マーク（絵文字＋3桁コード）** と送信内容（受信のみの場合はその旨）が表示される。
   - 内容と相手を確認し、両端末で **「はい」** をタップする（「いいえ」でホームへ戻る）。
5. **送信／受信の実行（Step C）**：
   - 上方向矢印ガイド付きの **「！」ボタンを上にスワイプ（PC は上へドラッグ）** して発射する。
   - 送信・受信が完了すると、受け取ったリンク一覧が表示される（履歴にも自動保存）。
6. **受信履歴の確認**：
   - ホーム画面で下部の半円ドームを **2 回タップ（ダブルタップ）** すると受信履歴モーダルが開き、リンクをタップするとドメイン確認後に開けます。

#### 実機テストでつまずきやすいポイント
- **PC（localhost）とスマホ（trycloudflare）でマッチしない**：PC は `127.0.0.1`、スマホは別 IP として認識されるため、Step 1 のサーバー起動時に必ず `MATCH_ALLOW_OPEN_BETA=true`（および時間差を緩める `MATCH_MAX_TIME_DIFF_MS=1500`）を付けてください。
- **スマホ同士で別回線（5G と Wi-Fi）**：位置情報が許可されていれば別回線でもマッチしますが、屋内や位置情報未許可の場合は `MATCH_ALLOW_OPEN_BETA=true` を付けて試してください。
- **iPad / iPhone でコツンが反応しにくい**：物理コツンの代わりに「！」ボタンの同時押しでもそのままマッチングできます。物理コツンを使う場合は下の「3. センサー感度の調整メモ」を参照して閾値を下げてみてください。
- **iPad / iPhone で誤ってセンサーを拒否した**：Safari のタブを一度閉じて開き直すと再確認できます。

---

## 3. センサー感度の調整メモ

加速度センサーの感度は **`backend/client/src/sensor.ts`** の先頭付近にある定数で調整できます。

```ts
// backend/client/src/sensor.ts
const LINEAR_ACCEL_THRESHOLD = 11;   // 重力除去済み加速度の検知閾値（m/s²）
const GRAVITY_DELTA_THRESHOLD = 13;  // 重力込み加速度の差分検知閾値（m/s²）
const TAP_COOLDOWN_MS = 700;         // 連続発火を防ぐクールダウン（ms）
```

### 調整の目安
- **反応が鈍い・iPad など重い端末でコツンが検知されない場合**：
  - `LINEAR_ACCEL_THRESHOLD` と `GRAVITY_DELTA_THRESHOLD` の数値を **下げる**
  - 目安：スマホ標準 `8〜11` / 軽めのコツン・iPad 対応 `5〜7`
- **持っているだけで誤爆する場合**：
  - 上記 2 つの数値を **上げる**（例：`12〜16`）
- **1 回の接触で 2 回反応してしまう場合**：
  - `TAP_COOLDOWN_MS` を少し伸ばす（例：`900〜1000`）

---

## 4. フロントデザインの変更方法

このプロジェクトは、**バックエンド側ロジック（`backend/client/src/*`）とフロント UI（`frontend/src/ui.ts`）が `UiModule` / `UiHandlers` 契約で完全に分離**されています。

### 疎結合ルール（重要）
- UI ファイル（`frontend/src/ui.ts` 等）から **`backend/client/src/app.ts` や `net.ts` / `sensor.ts` / `store.ts` / `link.ts` を直接 import しないでください**。
- 参照してよいのは次の型定義ファイルだけです：
  - `backend/client/src/contracts.ts`（`UiModule` / `UiHandlers`）
  - `backend/shared/types.ts`（`ContactItem` / `SafeLink` / `ReceivedRecord` / `ErrorCode` 等）
- ユーザーのボタン操作などは、すべて `bindHandlers(handlers)` で受け取った `handlers.on〜(...)` を呼び出します。

---

### パターン A：現在の UI の見た目・レイアウト・文言を変える（いちばん手軽）

編集するファイルは次の 2 つだけです：

1. **`frontend/src/dial.css`**
   - 配色・扇形カードのサイズ・半円ドーム・「！」ボタン・モーダルやアニメーションを自由に変更できます。
2. **`frontend/src/ui.ts`**
   - ホーム画面の扇形カルーセル・待機画面・確認画面・上スワイプ発射画面・各種モーダルの DOM 構造や文言・演出を変更できます。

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
   これだけで、マッチング・センサー・保存・セキュリティ検証などのロジックを一切壊さずにデザインだけを丸ごと入れ替えられます。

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

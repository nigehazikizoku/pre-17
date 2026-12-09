# Bump Share 開発・βテスト・フロント改修ガイド

> ルートの `README.md` は提出用アピールシートのため残しています。開発手順・βテスト方法・フロントデザインの変更方法はこのファイルを参照してください。

---

## 1. フォルダ構成

```text
pre-17/
├── README.md                  # 提出用アピールシート
├── README_DEV.md              # 本ドキュメント（開発・βテスト・デザイン変更手順）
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
- **相互交換（`exchange`・主軸）**：両端末が自分の連絡先を選んで待機し、**1 回のコツンで双方向に連絡先を交換**します。
- **片方向（`sender` / `receiver`・サブ機能）**：一方的に送るだけ／受け取るだけの用途も残しています。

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
| `MATCH_MAX_TIME_DIFF_MS` | `500` | 同時振動マッチングの許容時間差（ms）。手動ボタン検証時は `1500〜2500` が試しやすい |
| `MATCH_MAX_DISTANCE_METERS` | `50` | 位置情報による近接判定の許容距離（m） |
| `MATCH_ALLOW_OPEN_BETA` | `false` | `true` にすると別回線かつ位置情報オフでもタイミング一致のみでマッチ可能 |

---

### Step 2: フロントエンドを起動する（ターミナル 2）

```bash
cd frontend
npm install
npm run dev
```

- PC のブラウザ 2 タブで試すだけなら、このまま `http://localhost:5173` を 2 タブで開き、待機画面の「手動で接触テスト」ボタンを同時に押せば確認できます。

---

### Step 3: Android / iPad 実機で試す（HTTPS トンネル・ターミナル 3）

iPad（Safari）や Android（Chrome）では **HTTPS 環境でないと加速度センサーが動作しません**。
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

ログの中に表示される `https://xxxx-xxxx-xxxx.trycloudflare.com` を Android と iPad で開きます（終了は `Ctrl + C`）。

#### 代替手段（予備）
- **`localhost.run`（追加インストール不要・混雑時は接続不可のことあり）**
  ```bash
  ssh -R 80:localhost:5173 nokey@localhost.run
  ```
- **VS Code ポート転送**：「ポート」タブで `5173` を右クリック →「ポートの可視性」→「パブリック」

---

### Step 4: 実機（Android・iPad）での操作手順

1. **Android（Chrome）** と **iPad（Safari）** で、Step 3 の `https://...` URL を開く。
2. **「✏️ 自分のURL・プリセットを編集」** を開き、送りたい任意の `https://...` URL や SNS を登録する（不要なサンプル項目は「削除」可能）。
   - よく使う組み合わせがある場合は、同じ画面下の **「⭐ 送信プリセット（URL セット）」** で名前を付けて保存しておくと、交換時にワンタップで呼び出せます。
   - 登録内容は端末のブラウザ内（`localStorage`）に自動保存されます。
3. 両端末で **「🤝 お互いに交換する（1回のコツン）」** → プリセットまたは個別チェックで送る URL を選択 → **「この内容で接触待機へ」** を押す。
4. **★ iPad / iPhone（Safari）での必須操作**：
   待機画面の **「センサーを有効にする（iPhone / iPad は必須）」** をタップし、「動作と方向へのアクセス」を **許可** する。
5. 両端末が待機画面になったら、同時にコツンと当てる（または「手動で接触テスト」を同時に押す）。
6. 相互に保存した URL が届き、受信リンク画面からそのまま開ければ成功！

#### 実機テストでつまずきやすいポイント
- **同じ Wi-Fi かどうか**：両端末で位置情報が許可されていれば別回線でもマッチしますが、屋内や位置情報未許可の場合は「同じグローバル IP（＝同じ Wi-Fi）」で近接判定します。別回線で試す場合はサーバー起動時に `MATCH_ALLOW_OPEN_BETA=true` を付けてください。
- **iPad でコツンが反応しにくい**：iPad はスマホより重く加速度ピークが出にくいため、下の「3. センサー感度の調整メモ」を参照して閾値を下げてみてください。
- **iPad で誤ってセンサーを拒否した**：Safari のタブを一度閉じて開き直すと再確認できます。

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

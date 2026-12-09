/**
 * @fileoverview 待機登録・同時振動マッチング・送受信モジュールの本実装差し替え用ファイル。
 *
 * 【差し替え手順】
 * - 実装した関数を `netReal` オブジェクトに追加すると、`main.ts` の
 *   `{ ...netStub, ...netReal }` によって自動的にハリボテから本実装へ切り替わる。
 *
 * 【実装すべき内容（担当3）】
 * - `backend/server` の WebSocket サーバーへ接続し、`ClientWsMessage` / `ServerWsMessage` で通信する
 * - `enterStandby`: WebSocket 接続 → `standby:enter` 送信 → `payload:receive` を `onPayload` へ、
 *   予期せぬ切断を `onClose` へ接続する
 * - `notifyTapAndMatch`: `tap:notify` 送信 → `match:established` を待機（タイムアウト時は `MATCH_TIMEOUT`）
 * - `sendPayload`: `payload:send` 送信（失敗時は `SEND_FAILED`）
 * - `leaveStandby`: `standby:leave` 送信および接続・タイマーの後始末
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `sensor` / `app` / `ui`）を一切 import しない。
 * - 失敗は throw せず必ず `Result` 型で返す。
 */

import type { NetModule } from './contracts';

export const netReal: Partial<NetModule> = {
  // TODO: 実装できた関数からここへ追加して net.stub.ts を上書きする
  // async enterStandby(role, onPayload, onClose) { ... },
  // async notifyTapAndMatch(event) { ... },
  // async sendPayload(session, payload) { ... },
  // leaveStandby() { ... },
};

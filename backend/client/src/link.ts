/**
 * @fileoverview リンク検査・正規化モジュールの本実装差し替え用ファイル。
 *
 * 【差し替え手順】
 * - 実装した関数を `linkReal` オブジェクトに追加すると、`main.ts` の
 *   `{ ...linkStub, ...linkReal }` によって自動的にハリボテから本実装へ切り替わる。
 *
 * 【実装すべき内容（担当1）】
 * - `validateLink`: `https:` / `tel:` / `mailto:` スキーム検査とドメイン抽出（失敗時は `{ ok: false, error: 'INVALID_LINK' }`）
 * - `sanitizePayload`: 受信した `unknown` を検証し、`SafeLink[]` へ変換（不正データは拒否）
 * - `normalizeInput`: SNS ID（`@user` 等）や電話番号・メールアドレスの正規化
 *
 * 【疎結合ルール】
 * - 他モジュール（`store` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 * - 失敗は throw せず必ず `Result` 型で返す。
 */

import type { LinkModule } from './contracts';

export const linkReal: Partial<LinkModule> = {
  // TODO: 実装できた関数からここへ追加して link.stub.ts を上書きする
  // validateLink(value) { ... },
  // sanitizePayload(raw) { ... },
  // normalizeInput(type, service, input) { ... },
};

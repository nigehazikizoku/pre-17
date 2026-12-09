/**
 * @fileoverview 端末内保存モジュールの本実装差し替え用ファイル。
 *
 * 【差し替え手順】
 * - 実装した関数を `storeReal` オブジェクトに追加すると、`main.ts` の
 *   `{ ...storeStub, ...storeReal }` によって自動的にハリボテから本実装へ切り替わる。
 *
 * 【実装すべき内容（担当1）】
 * - `localStorage` 等を用いた連絡先項目・履歴・テンプレートの読み書き
 * - `addHistory`: 履歴削除機能を持たないため、最大 50 件まで保持し超過分は古い順に自動削除する
 * - ストレージ容量超過・JSON 破損・アクセス拒否などの失敗は throw せず
 *   `{ ok: false, error: 'STORAGE_FAILED' }` で返す
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { StoreModule } from './contracts';

export const storeReal: Partial<StoreModule> = {
  // TODO: 実装できた関数からここへ追加して store.stub.ts を上書きする
  // listItems() { ... },
  // resolveItems(itemIds, templateIds) { ... },
  // saveItem(item) { ... },
  // deleteItem(itemId) { ... },
  // addHistory(links) { ... },
  // listHistory() { ... },
  // listTemplates() { ... },
  // saveTemplate(template) { ... },
  // deleteTemplate(templateId) { ... },
};

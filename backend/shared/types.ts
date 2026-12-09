/**
 * @fileoverview クライアント・サーバー共通のデータ型定義。
 *
 * 【責務】
 * - 3人並行開発の単一ソースとなるドメイン型・結果型・エラーコードを定義する
 * - `frontend` / `backend/client` と `backend/server` の双方がこのファイルを参照する
 *
 * 【ルール】
 * - 処理の失敗は例外（throw）ではなく `Result<T>`（`{ ok: false, error: ErrorCode }`）で表現する。
 */

/** 端末に登録する連絡先・SNS 項目 1 件 */
export interface ContactItem {
  id: string;
  type: 'sns' | 'phone' | 'email' | 'url';
  label: string;
  value: string;
}

/** 送信側から受信側へ一括転送するペイロード */
export interface SharePayload {
  version: number;
  items: Array<Pick<ContactItem, 'type' | 'label' | 'value'>>;
}

/** スキーム検証・サニタイズ済みの安全なリンク */
export interface SafeLink {
  type: ContactItem['type'];
  label: string;
  value: string;
  domain: string;
}

/** 受信履歴レコード（端末ローカル保存用・最大 50 件保持） */
export interface ReceivedRecord {
  id: string;
  receivedAt: string;
  links: SafeLink[];
}

/** 端末の役割（exchange: 1回の接触で相互交換 / sender: 片方向送信 / receiver: 片方向受信） */
export type Role = 'exchange' | 'sender' | 'receiver';

/** 加速度センサーによる接触（振動）検知イベント */
export interface TapEvent {
  timestamp: number;
  geo?: {
    lat: number;
    lng: number;
  };
}

/** 同時振動マッチング成立後に確立される一時セッション */
export interface Session {
  sessionId: string;
  role: Role;
}

/** アプリ全体で統一使用するエラーコード */
export type ErrorCode =
  | 'INVALID_LINK'
  | 'PERMISSION_DENIED'
  | 'MATCH_TIMEOUT'
  | 'SEND_FAILED'
  | 'DISCONNECTED'
  | 'STORAGE_FAILED';

/** 例外を投げずに成否を表現する Result 型 */
export type Result<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorCode };

/** 送信項目の組み合わせテンプレート（任意機能用） */
export interface Template {
  id: string;
  name: string;
  itemIds: string[];
}

// ============================================================================
// クライアント ↔ サーバー WebSocket メッセージ契約（共通プロトコル型）
// ============================================================================

export type ClientWsMessage =
  | { type: 'standby:enter'; role: Role }
  | { type: 'tap:notify'; event: TapEvent }
  | { type: 'payload:send'; sessionId: string; payload: SharePayload }
  | { type: 'standby:leave' };

export type ServerWsMessage =
  | { type: 'standby:entered'; standbyId: string; role: Role }
  | { type: 'match:established'; session: Session }
  | { type: 'payload:receive'; sessionId: string; payload: unknown }
  | { type: 'transfer:complete'; sessionId: string }
  | { type: 'error'; error: ErrorCode };

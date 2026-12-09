/**
 * @fileoverview 待機登録・同時振動マッチング・送受信モジュールのハリボテ（スタブ）。
 *
 * 【責務】
 * - サーバー未起動でもブラウザ単体で送信側・受信側フローを通し確認できるようにする
 * - `enterStandby` / `notifyTapAndMatch` / `sendPayload` / `leaveStandby` の擬似実装を提供する
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `sensor` / `app` / `ui`）を一切 import しない。
 */

import type { Result, Role, Session, SharePayload, TapEvent } from '../../shared/types';
import type { NetModule } from './contracts';

let standbyRole: Role | null = null;
let onPayloadCallback: ((raw: unknown) => void) | null = null;
let onCloseCallback: (() => void) | null = null;
let dummyReceiveTimer: ReturnType<typeof setTimeout> | null = null;

const DUMMY_RAW_INCOMING_PAYLOAD: SharePayload = {
  version: 1,
  items: [
    { type: 'sns', label: 'X (Dummy)', value: 'https://x.com/example_user' },
    { type: 'url', label: 'Portfolio (Dummy)', value: 'https://example.com' },
  ],
};

export async function enterStandby(
  role: Role,
  onPayload: (raw: unknown) => void,
  onClose: () => void,
): Promise<Result> {
  console.log('[net.stub] enterStandby', { role });
  standbyRole = role;
  onPayloadCallback = onPayload;
  onCloseCallback = onClose;
  return { ok: true, data: undefined };
}

export async function notifyTapAndMatch(event: TapEvent): Promise<Result<Session>> {
  const role: Role = standbyRole ?? 'exchange';
  const session: Session = {
    sessionId: 'dummy-session',
    role,
  };
  console.log('[net.stub] notifyTapAndMatch', { timestamp: event.timestamp, session });

  // 相互交換・受信側テスト時はマッチング成立の直後にダミーペイロード受信を擬似発火する
  if ((role === 'receiver' || role === 'exchange') && onPayloadCallback) {
    const callback = onPayloadCallback;
    if (dummyReceiveTimer !== null) {
      clearTimeout(dummyReceiveTimer);
    }
    dummyReceiveTimer = setTimeout(() => {
      dummyReceiveTimer = null;
      console.log('[net.stub] firing dummy incoming payload for receiver test');
      callback(DUMMY_RAW_INCOMING_PAYLOAD);
    }, 300);
  }

  return { ok: true, data: session };
}

export async function sendPayload(session: Session, payload: SharePayload): Promise<Result> {
  console.log('[net.stub] sendPayload', {
    sessionId: session.sessionId,
    role: session.role,
    itemCount: payload.items.length,
  });
  return { ok: true, data: undefined };
}

export function leaveStandby(): void {
  console.log('[net.stub] leaveStandby', { previousRole: standbyRole });
  if (dummyReceiveTimer !== null) {
    clearTimeout(dummyReceiveTimer);
    dummyReceiveTimer = null;
  }
  standbyRole = null;
  onPayloadCallback = null;
  onCloseCallback = null;
}

/** テスト用：意図的に切断コールバックを発火させたい場合に使用 */
export function triggerDummyDisconnect(): void {
  if (onCloseCallback) {
    console.log('[net.stub] triggerDummyDisconnect');
    onCloseCallback();
  }
}

export const netStub: NetModule = {
  enterStandby,
  notifyTapAndMatch,
  sendPayload,
  leaveStandby,
};

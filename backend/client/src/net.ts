/**
 * @fileoverview 待機登録・同時振動マッチング・送受信モジュール（WebSocket 本実装）。
 *
 * 【責務】
 * - `backend/server` の WebSocket サーバー（`/ws`）へ接続し、`ClientWsMessage` / `ServerWsMessage` で通信する
 * - `enterStandby`: WebSocket 接続 → `standby:enter` 送信 → `payload:receive` を `onPayload` へ、
 *   予期せぬ切断を `onClose` へ接続する
 * - `notifyTapAndMatch`: `tap:notify` 送信 → `match:established` を待機（タイムアウト時は `MATCH_TIMEOUT`）
 * - `sendPayload`: `payload:send` 送信 → `transfer:complete` を待機（失敗時は `SEND_FAILED`）
 * - `leaveStandby`: `standby:leave` 送信および接続・タイマーの後始末
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `sensor` / `app` / `ui`）を一切 import しない。
 * - 失敗は throw せず必ず `Result` 型で返す。
 */

import type {
  ClientWsMessage,
  Result,
  Role,
  ServerWsMessage,
  Session,
  SharePayload,
  TapEvent,
} from '../../shared/types';
import type { NetModule } from './contracts';

const CONNECT_TIMEOUT_MS = 5_000;
const MATCH_WAIT_TIMEOUT_MS = 3_500;
const SEND_WAIT_TIMEOUT_MS = 5_000;

interface PendingRequest<T> {
  resolve: (result: Result<T>) => void;
  timer: ReturnType<typeof setTimeout>;
}

let socket: WebSocket | null = null;
const intentionalCloses = new WeakSet<WebSocket>();
let onPayloadHandler: ((raw: unknown) => void) | null = null;
let onCloseHandler: (() => void) | null = null;

let pendingStandby: PendingRequest<void> | null = null;
let pendingMatch: PendingRequest<Session> | null = null;
let pendingTransfer: PendingRequest<void> | null = null;

function resolveWsUrl(): string {
  const configured = import.meta.env?.VITE_WS_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function clearPending<T>(
  ref: PendingRequest<T> | null,
  fallbackResult?: Result<T>,
): null {
  if (ref) {
    clearTimeout(ref.timer);
    if (fallbackResult) {
      ref.resolve(fallbackResult);
    }
  }
  return null;
}

function sendJson(msg: ClientWsMessage): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    socket.send(JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}

function cleanupSocket(): void {
  pendingStandby = clearPending(pendingStandby, { ok: false, error: 'DISCONNECTED' });
  pendingMatch = clearPending(pendingMatch, { ok: false, error: 'DISCONNECTED' });
  pendingTransfer = clearPending(pendingTransfer, { ok: false, error: 'SEND_FAILED' });

  const oldSocket = socket;
  socket = null;
  if (oldSocket && oldSocket.readyState <= WebSocket.OPEN) {
    intentionalCloses.add(oldSocket);
    try {
      oldSocket.close();
    } catch {
      // ignore
    }
  }
}

function handleServerMessage(rawText: string): void {
  let msg: ServerWsMessage;
  try {
    msg = JSON.parse(rawText) as ServerWsMessage;
  } catch {
    return;
  }

  switch (msg.type) {
    case 'standby:entered': {
      if (pendingStandby) {
        const req = pendingStandby;
        pendingStandby = null;
        clearTimeout(req.timer);
        req.resolve({ ok: true, data: undefined });
      }
      break;
    }

    case 'match:established': {
      if (pendingMatch) {
        const req = pendingMatch;
        pendingMatch = null;
        clearTimeout(req.timer);
        req.resolve({ ok: true, data: msg.session });
      }
      break;
    }

    case 'payload:receive': {
      onPayloadHandler?.(msg.payload);
      break;
    }

    case 'transfer:complete': {
      if (pendingTransfer) {
        const req = pendingTransfer;
        pendingTransfer = null;
        clearTimeout(req.timer);
        req.resolve({ ok: true, data: undefined });
      }
      break;
    }

    case 'error': {
      if (pendingStandby) {
        const req = pendingStandby;
        pendingStandby = null;
        clearTimeout(req.timer);
        req.resolve({ ok: false, error: msg.error });
      } else if (pendingMatch) {
        const req = pendingMatch;
        pendingMatch = null;
        clearTimeout(req.timer);
        req.resolve({ ok: false, error: msg.error });
      } else if (pendingTransfer) {
        const req = pendingTransfer;
        pendingTransfer = null;
        clearTimeout(req.timer);
        req.resolve({ ok: false, error: msg.error });
      }
      break;
    }
  }
}

export async function enterStandby(
  role: Role,
  onPayload: (raw: unknown) => void,
  onClose: () => void,
): Promise<Result> {
  cleanupSocket();
  onPayloadHandler = onPayload;
  onCloseHandler = onClose;

  let ws: WebSocket;
  try {
    ws = new WebSocket(resolveWsUrl());
  } catch {
    return { ok: false, error: 'DISCONNECTED' };
  }
  socket = ws;

  return new Promise<Result>((resolve) => {
    const timer = setTimeout(() => {
      pendingStandby = null;
      cleanupSocket();
      resolve({ ok: false, error: 'DISCONNECTED' });
    }, CONNECT_TIMEOUT_MS);

    pendingStandby = { resolve, timer };

    ws.addEventListener('open', () => {
      if (!sendJson({ type: 'standby:enter', role })) {
        pendingStandby = clearPending(pendingStandby, { ok: false, error: 'DISCONNECTED' });
      }
    });

    ws.addEventListener('message', (event) => {
      if (socket !== ws) {
        return;
      }
      if (typeof event.data === 'string') {
        handleServerMessage(event.data);
      }
    });

    ws.addEventListener('error', () => {
      if (socket !== ws) {
        return;
      }
      if (pendingStandby) {
        pendingStandby = clearPending(pendingStandby, { ok: false, error: 'DISCONNECTED' });
      }
    });

    ws.addEventListener('close', () => {
      const wasIntentional = intentionalCloses.has(ws);
      intentionalCloses.delete(ws);

      if (socket !== ws) {
        return;
      }
      socket = null;

      pendingStandby = clearPending(pendingStandby, { ok: false, error: 'DISCONNECTED' });
      pendingMatch = clearPending(pendingMatch, { ok: false, error: 'DISCONNECTED' });
      pendingTransfer = clearPending(pendingTransfer, { ok: false, error: 'SEND_FAILED' });

      if (!wasIntentional) {
        onCloseHandler?.();
      }
    });
  });
}

export async function notifyTapAndMatch(event: TapEvent): Promise<Result<Session>> {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return { ok: false, error: 'DISCONNECTED' };
  }

  pendingMatch = clearPending(pendingMatch, { ok: false, error: 'MATCH_TIMEOUT' });

  return new Promise<Result<Session>>((resolve) => {
    const timer = setTimeout(() => {
      pendingMatch = null;
      resolve({ ok: false, error: 'MATCH_TIMEOUT' });
    }, MATCH_WAIT_TIMEOUT_MS);

    pendingMatch = { resolve, timer };

    if (!sendJson({ type: 'tap:notify', event })) {
      pendingMatch = clearPending(pendingMatch, { ok: false, error: 'DISCONNECTED' });
    }
  });
}

export async function sendPayload(session: Session, payload: SharePayload): Promise<Result> {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return { ok: false, error: 'SEND_FAILED' };
  }

  pendingTransfer = clearPending(pendingTransfer, { ok: false, error: 'SEND_FAILED' });

  return new Promise<Result>((resolve) => {
    const timer = setTimeout(() => {
      pendingTransfer = null;
      resolve({ ok: false, error: 'SEND_FAILED' });
    }, SEND_WAIT_TIMEOUT_MS);

    pendingTransfer = { resolve, timer };

    if (!sendJson({ type: 'payload:send', sessionId: session.sessionId, payload })) {
      pendingTransfer = clearPending(pendingTransfer, { ok: false, error: 'SEND_FAILED' });
    }
  });
}

export function leaveStandby(): void {
  if (socket && socket.readyState === WebSocket.OPEN) {
    sendJson({ type: 'standby:leave' });
  }
  onPayloadHandler = null;
  onCloseHandler = null;
  cleanupSocket();
}

export const netReal: Partial<NetModule> = {
  enterStandby,
  notifyTapAndMatch,
  sendPayload,
  leaveStandby,
};

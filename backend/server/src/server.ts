/**
 * @fileoverview Node.js WebSocket 中継サーバーの骨組み（待機プール・同時振動マッチング・データ中継）。
 *
 * 【責務】
 * - 送信側・受信側の待機登録（`handleStandby`）をインメモリのみで管理する
 * - 両端末からの接触イベント（`handleTap`）を受理し、時間差（500ms 以内等）と近接条件でペアを照合する
 * - 成立した `Session` 間で連絡先ペイロードを検証・中継（`relayPayload`）し、完了後は即座にメモリ破棄する
 * - キャンセル・切断（`handleLeave` / `handleDisconnect`）および TTL 超過時にインメモリ状態を破棄する
 *
 * 【絶対ルール（ゼロ永続化・ログ制限）】
 * - データベースやファイルへの保存は一切行わない（インメモリ `Map` のみ）。
 * - 送信ペイロード（`SharePayload`）、連絡先リンク、個人情報、生 IP アドレス、位置情報座標は
 *   `console.log` 等を含めログに一切出力しない。
 * - 失敗は throw せず `Result<T>` 型で扱い、クライアントへは安全な `ErrorCode` のみ返す。
 */

import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type {
  ClientWsMessage,
  ErrorCode,
  Result,
  Role,
  ServerWsMessage,
  Session,
  SharePayload,
  TapEvent,
} from '../../shared/types.js';

export interface RelayServerConfig {
  host: string;
  port: number;
  maxTimeDiffMs: number;
  maxDistanceMeters: number;
  standbyTtlMs: number;
  sessionTtlMs: number;
}

/** インメモリで保持する待機エントリ（生 IP は保持せずハッシュ済み近接キーのみ扱う想定） */
export interface StandbyRecord {
  standbyId: string;
  connectionId: string;
  role: Role;
  networkKey?: string;
  tap?: TapEvent;
  tapReceivedAtMs?: number;
  expiresAtMs: number;
}

/** マッチング成立後に転送完了まで一時保持するセッション（完了時・TTL超過時に即座破棄） */
export interface ActiveSession {
  sessionId: string;
  senderConnectionId: string;
  receiverConnectionId: string;
  senderStandbyId: string;
  receiverStandbyId: string;
  expiresAtMs: number;
}

export interface RelayServer {
  start(): Promise<void>;
  stop(): Promise<void>;
  handleStandby(connectionId: string, role: Role, networkKey?: string): Result<StandbyRecord>;
  handleTap(connectionId: string, event: TapEvent): Result<Session | null>;
  relayPayload(connectionId: string, sessionId: string, payload: SharePayload): Result;
  handleLeave(connectionId: string): void;
}

/**
 * 個人情報・ペイロードを含まない安全な運用ログのみ出力するヘルパー。
 */
function logSafeEvent(event: string, meta?: Record<string, string | number | boolean>): void {
  const entry = {
    ts: new Date().toISOString(),
    event,
    ...(meta ?? {}),
  };
  console.info(JSON.stringify(entry));
}

function sendMessage(socket: WebSocket | undefined, message: ServerWsMessage): boolean {
  if (!socket || socket.readyState !== socket.OPEN) {
    return false;
  }
  socket.send(JSON.stringify(message));
  return true;
}

function sendError(socket: WebSocket | undefined, error: ErrorCode): void {
  sendMessage(socket, { type: 'error', error });
}

function parseClientMessage(raw: RawData): ClientWsMessage | null {
  try {
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
      return null;
    }
    return parsed as ClientWsMessage;
  } catch {
    return null;
  }
}

/**
 * 同時振動マッチング中継サーバーの骨組みを生成する。
 */
export function createRelayServer(config: RelayServerConfig): RelayServer {
  const connections = new Map<string, WebSocket>();
  const standbyPool = new Map<string, StandbyRecord>(); // key: connectionId
  const activeSessions = new Map<string, ActiveSession>(); // key: sessionId

  let cleanupTimer: ReturnType<typeof setInterval> | null = null;
  let idCounter = 0;

  const httpServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          standbyCount: standbyPool.size,
          activeSessionCount: activeSessions.size,
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wsServer = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 16 * 1024,
  });

  function nextId(prefix: string): string {
    idCounter += 1;
    return `${prefix}-${Date.now()}-${idCounter}`;
  }

  function purgeExpired(nowMs: number = Date.now()): void {
    for (const [connId, record] of standbyPool.entries()) {
      if (record.expiresAtMs <= nowMs) {
        standbyPool.delete(connId);
      }
    }
    for (const [sessionId, session] of activeSessions.entries()) {
      if (session.expiresAtMs <= nowMs) {
        activeSessions.delete(sessionId);
      }
    }
  }

  function handleStandby(
    connectionId: string,
    role: Role,
    networkKey?: string,
  ): Result<StandbyRecord> {
    const record: StandbyRecord = {
      standbyId: nextId('standby'),
      connectionId,
      role,
      ...(networkKey ? { networkKey } : {}),
      expiresAtMs: Date.now() + config.standbyTtlMs,
    };
    standbyPool.set(connectionId, record);

    logSafeEvent('standby_entered', { role, standbyCount: standbyPool.size });
    sendMessage(connections.get(connectionId), {
      type: 'standby:entered',
      standbyId: record.standbyId,
      role,
    });
    return { ok: true, data: record };
  }

  function handleTap(connectionId: string, event: TapEvent): Result<Session | null> {
    const self = standbyPool.get(connectionId);
    if (!self) {
      return { ok: false, error: 'DISCONNECTED' };
    }

    self.tap = event;
    self.tapReceivedAtMs = Date.now();

    // TODO（担当3）: 同時振動マッチング本実装
    // 1. 対ロール（sender <-> receiver）の待機エントリから tap 済み候補を抽出
    // 2. タイムスタンプ差（config.maxTimeDiffMs 以内）および近接条件（geo 距離 / networkKey 一致）を判定
    // 3. マッチ成立時に ActiveSession を作成し、送信側・受信側の双方へ `match:established` を送信する
    logSafeEvent('tap_received', { role: self.role, standbyCount: standbyPool.size });
    return { ok: true, data: null };
  }

  function relayPayload(
    connectionId: string,
    sessionId: string,
    payload: SharePayload,
  ): Result {
    const session = activeSessions.get(sessionId);
    if (!session || session.senderConnectionId !== connectionId) {
      return { ok: false, error: 'SEND_FAILED' };
    }

    // TODO（担当3）: サーバー側のペイロード形式・URLスキーム検査（https:, tel:, mailto: のみ許可）
    // ※ payload の中身やリンク文字列は絶対にログ出力しないこと
    const receiverSocket = connections.get(session.receiverConnectionId);
    const relayed = sendMessage(receiverSocket, {
      type: 'payload:receive',
      sessionId,
      payload,
    });

    if (!relayed) {
      return { ok: false, error: 'SEND_FAILED' };
    }

    sendMessage(connections.get(session.senderConnectionId), {
      type: 'transfer:complete',
      sessionId,
    });

    // ゼロ永続化：転送完了直後にインメモリ状態を即座に破棄
    activeSessions.delete(sessionId);
    standbyPool.delete(session.senderConnectionId);
    standbyPool.delete(session.receiverConnectionId);

    logSafeEvent('payload_relayed', { itemCount: payload.items.length });
    return { ok: true, data: undefined };
  }

  function handleLeave(connectionId: string): void {
    const removed = standbyPool.delete(connectionId);
    for (const [sessionId, session] of activeSessions.entries()) {
      if (
        session.senderConnectionId === connectionId ||
        session.receiverConnectionId === connectionId
      ) {
        activeSessions.delete(sessionId);
      }
    }
    if (removed) {
      logSafeEvent('standby_left', { standbyCount: standbyPool.size });
    }
  }

  wsServer.on('connection', (socket: WebSocket, _req: IncomingMessage) => {
    const connectionId = nextId('conn');
    connections.set(connectionId, socket);
    logSafeEvent('ws_connected', { activeConnections: connections.size });

    // TODO（担当3）: _req の接続元 IP からソルト付きハッシュの networkKey を生成（生 IP は保持・出力しない）

    socket.on('message', (raw: RawData) => {
      const msg = parseClientMessage(raw);
      if (!msg) {
        sendError(socket, 'SEND_FAILED');
        return;
      }

      switch (msg.type) {
        case 'standby:enter': {
          const res = handleStandby(connectionId, msg.role);
          if (!res.ok) {
            sendError(socket, res.error);
          }
          break;
        }
        case 'tap:notify': {
          const res = handleTap(connectionId, msg.event);
          if (!res.ok) {
            sendError(socket, res.error);
          }
          break;
        }
        case 'payload:send': {
          const res = relayPayload(connectionId, msg.sessionId, msg.payload);
          if (!res.ok) {
            sendError(socket, res.error);
          }
          break;
        }
        case 'standby:leave': {
          handleLeave(connectionId);
          break;
        }
      }
    });

    socket.on('close', () => {
      handleLeave(connectionId);
      connections.delete(connectionId);
      logSafeEvent('ws_disconnected', { activeConnections: connections.size });
    });
  });

  async function start(): Promise<void> {
    cleanupTimer = setInterval(() => purgeExpired(), 5_000);
    await new Promise<void>((resolve) => {
      httpServer.listen(config.port, config.host, () => {
        logSafeEvent('server_started', { port: config.port });
        resolve();
      });
    });
  }

  async function stop(): Promise<void> {
    if (cleanupTimer !== null) {
      clearInterval(cleanupTimer);
      cleanupTimer = null;
    }
    standbyPool.clear();
    activeSessions.clear();
    for (const socket of connections.values()) {
      socket.close();
    }
    connections.clear();
    await new Promise<void>((resolve) => wsServer.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    logSafeEvent('server_stopped');
  }

  return {
    start,
    stop,
    handleStandby,
    handleTap,
    relayPayload,
    handleLeave,
  };
}

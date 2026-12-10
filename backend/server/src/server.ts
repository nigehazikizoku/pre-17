/**
 * @fileoverview Node.js WebSocket 中継サーバーの本実装（同時振動マッチング・ゼロ永続化・厳格検証）。
 *
 * 【責務】
 * - 送信側・受信側の待機登録（`handleStandby`）をインメモリのみで管理する
 * - 両端末からの接触イベント（`handleTap`）を受理し、時間差（デフォルト 500ms 以内）と
 *   近接条件（位置情報距離またはハッシュ化 IP 一致）で最適ペアを照合する
 * - 成立した `Session` 間で連絡先ペイロードの形式・URL スキーム（https:/tel:/mailto:）を検査して
 *   中継（`relayPayload`）し、完了直後にメモリから即座破棄する
 * - キャンセル・切断（`handleLeave`）および TTL 超過時にインメモリ状態を破棄する
 *
 * 【絶対ルール（ゼロ永続化・ログ制限）】
 * - データベースやファイルへの保存は一切行わない（インメモリ `Map` のみ）。
 * - 送信ペイロード（`SharePayload`）、連絡先リンク、個人情報、生 IP アドレス、位置情報座標は
 *   `console.log` 等を含めログに一切出力しない。
 */

import crypto from 'node:crypto';
import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type {
  ClientWsMessage,
  ContactItem,
  ErrorCode,
  Result,
  Role,
  ServerWsMessage,
  Session,
  SharePayload,
  TapEvent,
} from '../../shared/types.js';

const ALLOWED_SCHEMES = new Set(['https:', 'tel:', 'mailto:']);
const ALLOWED_ITEM_TYPES = new Set<ContactItem['type']>(['sns', 'phone', 'email', 'url']);
const MAX_PAYLOAD_BYTES = 8 * 1024;
const MAX_ITEMS = 20;
const MAX_URL_LENGTH = 2048;
const MAX_LABEL_LENGTH = 64;

export interface RelayServerConfig {
  host: string;
  port: number;
  maxTimeDiffMs: number;
  maxDistanceMeters: number;
  standbyTtlMs: number;
  sessionTtlMs: number;
  /** 異なる回線（例: 5G と Wi-Fi）かつ GPS 無効で β テストしたい場合のみ true にする */
  allowOpenBetaMatching?: boolean;
}

/** インメモリで保持する待機エントリ（生 IP は保持せずハッシュ済み近接キーのみ扱う） */
export interface StandbyRecord {
  standbyId: string;
  connectionId: string;
  role: Role;
  networkKey?: string;
  tap?: TapEvent;
  tapReceivedAtMs?: number;
  expiresAtMs: number;
}

/** マッチング成立後に転送完了まで一時保持するセッション（完了時・TTL 超過時に即座破棄） */
export interface ActiveSession {
  sessionId: string;
  mode: 'oneway' | 'exchange';
  /** 参加中の 2 端末の connectionId（片方向時は [sender, receiver]） */
  participants: [string, string];
  /** 片方向モード時の送信側 connectionId（相互交換モードでは undefined） */
  senderConnectionId?: string;
  /** 中継完了済みの送信元 connectionId（相互交換では 2 件揃った瞬間にセッション破棄） */
  relayedFrom: Set<string>;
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
 * 個人情報・ペイロード・生 IP・座標を含まない安全な運用ログのみ出力するヘルパー。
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

function normalizeIp(rawIp: string | undefined): string | undefined {
  if (!rawIp) {
    return undefined;
  }
  const first = rawIp.split(',')[0]?.trim();
  if (!first) {
    return undefined;
  }
  if (first === '::1') {
    return '127.0.0.1';
  }
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

function deriveNetworkKey(req: IncomingMessage, salt: string): string | undefined {
  const forwarded = req.headers['x-forwarded-for'];
  const headerIp = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = normalizeIp(headerIp) ?? normalizeIp(req.socket.remoteAddress);
  if (!ip) {
    return undefined;
  }
  return crypto.createHmac('sha256', salt).update(ip).digest('hex');
}

function calculateDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const earthRadiusMeters = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function isProximate(
  a: StandbyRecord,
  b: StandbyRecord,
  config: RelayServerConfig,
): { ok: boolean; method: 'geo' | 'network' | 'open_beta' | 'none' } {
  const geoA = a.tap?.geo;
  const geoB = b.tap?.geo;
  if (
    geoA &&
    geoB &&
    Number.isFinite(geoA.lat) &&
    Number.isFinite(geoA.lng) &&
    Number.isFinite(geoB.lat) &&
    Number.isFinite(geoB.lng)
  ) {
    const dist = calculateDistanceMeters(geoA, geoB);
    if (dist <= config.maxDistanceMeters) {
      return { ok: true, method: 'geo' };
    }
    return { ok: false, method: 'none' };
  }

  if (a.networkKey && b.networkKey && a.networkKey === b.networkKey) {
    return { ok: true, method: 'network' };
  }

  if (config.allowOpenBetaMatching) {
    return { ok: true, method: 'open_beta' };
  }

  return { ok: false, method: 'none' };
}

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isAllowedLinkUrl(rawValue: string): boolean {
  const value = rawValue.trim();
  if (!value || value.length > MAX_URL_LENGTH || hasControlChars(value)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  const scheme = parsed.protocol.toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) {
    return false;
  }

  if (scheme === 'https:') {
    return Boolean(parsed.hostname && parsed.hostname.includes('.'));
  }
  if (scheme === 'tel:') {
    return /^\+?[0-9]{5,20}$/.test(value.slice(4));
  }
  // mailto:
  const addr = value.slice(7).split('?')[0] ?? '';
  const at = addr.indexOf('@');
  return at > 0 && at < addr.length - 1 && addr.slice(at + 1).includes('.');
}

function validateSharePayload(payload: unknown): payload is SharePayload {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  const byteSize = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  if (byteSize > MAX_PAYLOAD_BYTES) {
    return false;
  }

  const candidate = payload as Record<string, unknown>;
  if (candidate.version !== 1 || !Array.isArray(candidate.items)) {
    return false;
  }
  if (candidate.items.length === 0 || candidate.items.length > MAX_ITEMS) {
    return false;
  }

  for (const rawItem of candidate.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      return false;
    }
    const item = rawItem as Record<string, unknown>;
    if (
      typeof item.type !== 'string' ||
      !ALLOWED_ITEM_TYPES.has(item.type as ContactItem['type']) ||
      typeof item.label !== 'string' ||
      typeof item.value !== 'string'
    ) {
      return false;
    }
    const label = item.label.trim();
    if (!label || label.length > MAX_LABEL_LENGTH || hasControlChars(label)) {
      return false;
    }
    if (!isAllowedLinkUrl(item.value)) {
      return false;
    }
  }

  return true;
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
 * 同時振動マッチング中継サーバーを生成する。
 */
export function createRelayServer(config: RelayServerConfig): RelayServer {
  const processSalt = crypto.randomBytes(32).toString('hex');
  const connections = new Map<string, WebSocket>();
  const connectionNetworkKeys = new Map<string, string>();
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
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${idCounter}`;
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
    if (role !== 'exchange' && role !== 'sender' && role !== 'receiver') {
      return { ok: false, error: 'SEND_FAILED' };
    }

    const resolvedNetworkKey = networkKey ?? connectionNetworkKeys.get(connectionId);
    const record: StandbyRecord = {
      standbyId: nextId('standby'),
      connectionId,
      role,
      ...(resolvedNetworkKey ? { networkKey: resolvedNetworkKey } : {}),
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
    const nowMs = Date.now();
    purgeExpired(nowMs);

    const self = standbyPool.get(connectionId);
    if (!self) {
      return { ok: false, error: 'DISCONNECTED' };
    }
    if (!event || typeof event.timestamp !== 'number' || !Number.isFinite(event.timestamp)) {
      return { ok: false, error: 'SEND_FAILED' };
    }

    self.tap = event;
    self.tapReceivedAtMs = nowMs;

    function rolesCanMatch(roleA: Role, roleB: Role): boolean {
      if (roleA === 'exchange') {
        return roleB === 'exchange' || roleB === 'receiver';
      }
      if (roleA === 'sender') {
        return roleB === 'receiver';
      }
      return roleB === 'sender' || roleB === 'exchange';
    }

    let bestCandidate: {
      record: StandbyRecord;
      timeDiffMs: number;
      method: 'geo' | 'network' | 'open_beta';
    } | null = null;

    for (const other of standbyPool.values()) {
      if (other.connectionId === self.connectionId) {
        continue;
      }
      if (!rolesCanMatch(self.role, other.role) || other.tapReceivedAtMs === undefined) {
        continue;
      }
      if (other.expiresAtMs <= nowMs) {
        continue;
      }

      const timeDiffMs = Math.abs(nowMs - other.tapReceivedAtMs);
      if (timeDiffMs > config.maxTimeDiffMs) {
        continue;
      }

      const prox = isProximate(self, other, config);
      if (!prox.ok || prox.method === 'none') {
        continue;
      }

      if (!bestCandidate || timeDiffMs < bestCandidate.timeDiffMs) {
        bestCandidate = { record: other, timeDiffMs, method: prox.method };
      }
    }

    if (!bestCandidate) {
      logSafeEvent('tap_waiting_counterpart', {
        role: self.role,
        standbyCount: standbyPool.size,
      });
      return { ok: true, data: null };
    }

    const sessionId = nextId('session');

    if (self.role === 'exchange' && bestCandidate.record.role === 'exchange') {
      const peer = bestCandidate.record;
      const activeSession: ActiveSession = {
        sessionId,
        mode: 'exchange',
        participants: [self.connectionId, peer.connectionId],
        relayedFrom: new Set<string>(),
        expiresAtMs: nowMs + config.sessionTtlMs,
      };

      // 排他マッチング：待機プールから即座に除外してセッションへ移行
      standbyPool.delete(self.connectionId);
      standbyPool.delete(peer.connectionId);
      activeSessions.set(sessionId, activeSession);

      const exchangeSession: Session = { sessionId, role: 'exchange' };
      sendMessage(connections.get(self.connectionId), {
        type: 'match:established',
        session: exchangeSession,
      });
      sendMessage(connections.get(peer.connectionId), {
        type: 'match:established',
        session: exchangeSession,
      });

      logSafeEvent('match_established', {
        mode: 'exchange',
        timeDiffMs: bestCandidate.timeDiffMs,
        proximityMethod: bestCandidate.method,
        activeSessionCount: activeSessions.size,
      });

      return { ok: true, data: exchangeSession };
    }

    const receiver = self.role === 'receiver' ? self : bestCandidate.record;
    const sender = receiver.connectionId === self.connectionId ? bestCandidate.record : self;

    const activeSession: ActiveSession = {
      sessionId,
      mode: 'oneway',
      participants: [sender.connectionId, receiver.connectionId],
      senderConnectionId: sender.connectionId,
      relayedFrom: new Set<string>(),
      expiresAtMs: nowMs + config.sessionTtlMs,
    };

    // 排他マッチング：待機プールから即座に除外してセッションへ移行
    standbyPool.delete(sender.connectionId);
    standbyPool.delete(receiver.connectionId);
    activeSessions.set(sessionId, activeSession);

    const senderSession: Session = { sessionId, role: 'sender' };
    const receiverSession: Session = { sessionId, role: 'receiver' };

    sendMessage(connections.get(sender.connectionId), {
      type: 'match:established',
      session: senderSession,
    });
    sendMessage(connections.get(receiver.connectionId), {
      type: 'match:established',
      session: receiverSession,
    });

    logSafeEvent('match_established', {
      mode: 'oneway',
      timeDiffMs: bestCandidate.timeDiffMs,
      proximityMethod: bestCandidate.method,
      activeSessionCount: activeSessions.size,
    });

    return { ok: true, data: self.role === 'sender' ? senderSession : receiverSession };
  }

  function relayPayload(
    connectionId: string,
    sessionId: string,
    payload: SharePayload,
  ): Result {
    const nowMs = Date.now();
    purgeExpired(nowMs);

    const session = activeSessions.get(sessionId);
    if (!session || !session.participants.includes(connectionId)) {
      return { ok: false, error: 'SEND_FAILED' };
    }
    if (session.mode === 'oneway' && session.senderConnectionId !== connectionId) {
      return { ok: false, error: 'SEND_FAILED' };
    }
    if (session.relayedFrom.has(connectionId)) {
      return { ok: false, error: 'SEND_FAILED' };
    }

    if (!validateSharePayload(payload)) {
      logSafeEvent('payload_rejected', { reason: 'invalid_link_or_schema' });
      return { ok: false, error: 'INVALID_LINK' };
    }

    const peerConnectionId =
      session.participants[0] === connectionId
        ? session.participants[1]
        : session.participants[0];

    const peerSocket = connections.get(peerConnectionId);
    const relayed = sendMessage(peerSocket, {
      type: 'payload:receive',
      sessionId,
      payload,
    });

    if (!relayed) {
      activeSessions.delete(sessionId);
      return { ok: false, error: 'SEND_FAILED' };
    }

    sendMessage(connections.get(connectionId), {
      type: 'transfer:complete',
      sessionId,
    });

    session.relayedFrom.add(connectionId);

    // ゼロ永続化：片方向は 1 件、相互交換は両方向（2 件）の転送完了直後にインメモリ状態を即座に破棄
    const completed =
      session.mode === 'oneway' || session.relayedFrom.size >= session.participants.length;
    if (completed) {
      activeSessions.delete(sessionId);
      standbyPool.delete(session.participants[0]);
      standbyPool.delete(session.participants[1]);
    }

    logSafeEvent('payload_relayed', {
      mode: session.mode,
      itemCount: payload.items.length,
      sessionCompleted: completed,
    });
    return { ok: true, data: undefined };
  }

  function handleLeave(connectionId: string): void {
    const removed = standbyPool.delete(connectionId);
    for (const [sessionId, session] of activeSessions.entries()) {
      if (session.participants.includes(connectionId)) {
        activeSessions.delete(sessionId);
      }
    }
    if (removed) {
      logSafeEvent('standby_left', { standbyCount: standbyPool.size });
    }
  }

  wsServer.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const connectionId = nextId('conn');
    connections.set(connectionId, socket);
    const networkKey = deriveNetworkKey(req, processSalt);
    if (networkKey) {
      connectionNetworkKeys.set(connectionId, networkKey);
    }

    logSafeEvent('ws_connected', { activeConnections: connections.size });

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
      connectionNetworkKeys.delete(connectionId);
      logSafeEvent('ws_disconnected', { activeConnections: connections.size });
    });
  });

  async function start(): Promise<void> {
    cleanupTimer = setInterval(() => purgeExpired(), 5_000);
    await new Promise<void>((resolve) => {
      httpServer.listen(config.port, config.host, () => {
        logSafeEvent('server_started', {
          port: config.port,
          maxTimeDiffMs: config.maxTimeDiffMs,
          allowOpenBetaMatching: Boolean(config.allowOpenBetaMatching),
        });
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
    connectionNetworkKeys.clear();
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

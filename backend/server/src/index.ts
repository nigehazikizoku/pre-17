/**
 * @fileoverview WebSocket 中継サーバーの起動エントリポイント。
 *
 * 【責務】
 * - 環境変数からポート・閾値・TTL 設定を読み込む
 * - `createRelayServer` を起動し、`SIGINT` / `SIGTERM` でグレースフルシャットダウンする
 */

import { createRelayServer, type RelayServerConfig } from './server.js';

function readNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const config: RelayServerConfig = {
  host: process.env.HOST ?? '0.0.0.0',
  port: readNumberEnv('PORT', 8080),
  maxTimeDiffMs: readNumberEnv('MATCH_MAX_TIME_DIFF_MS', 500),
  maxDistanceMeters: readNumberEnv('MATCH_MAX_DISTANCE_METERS', 50),
  standbyTtlMs: readNumberEnv('STANDBY_TTL_MS', 60_000),
  sessionTtlMs: readNumberEnv('SESSION_TTL_MS', 60_000),
  allowOpenBetaMatching: process.env.MATCH_ALLOW_OPEN_BETA === 'true',
};

const server = createRelayServer(config);

async function shutdown(): Promise<void> {
  await server.stop();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

void server.start();

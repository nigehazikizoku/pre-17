/**
 * @fileoverview ボタンタップ契機の接触イベント発火モジュール。
 *
 * 【責務】
 * - `requestSensorPermission`: ボタンタップ接続への移行に伴い常に `true` を返す（契約互換用）。
 * - `startTapDetection`: 待機中のタップコールバックを登録し、可能であれば位置情報を事前取得する。
 * - `stopTapDetection`: コールバックを解除し、待機終了後の誤発火を防ぐ。
 * - `triggerManualTap`: 接続ボタン押下時にクールダウン判定のうえ `TapEvent({ timestamp, geo? })` を発火する。
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { TapEvent } from '../../shared/types';
import type { SensorModule } from './contracts';

/** ボタン連打による連続発火を防ぐクールダウン時間（ミリ秒） */
const TAP_COOLDOWN_MS = 500;

let activeCallback: ((event: TapEvent) => void) | null = null;
let lastTapAtMs = 0;
let cachedGeo: TapEvent['geo'] | undefined;

function refreshGeoNonBlocking(): void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return;
  }
  try {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        cachedGeo = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
      },
      () => {
        // 位置情報未許可・失敗時は無音で IP ベース近接判定へフォールバックする
      },
      { enableHighAccuracy: false, timeout: 3000, maximumAge: 30_000 },
    );
  } catch {
    // 非対応環境では無視
  }
}

function buildTapEvent(): TapEvent {
  return cachedGeo
    ? { timestamp: Date.now(), geo: { ...cachedGeo } }
    : { timestamp: Date.now() };
}

export async function requestSensorPermission(): Promise<boolean> {
  // ボタンタップ接続では加速度センサーの明示的許可は不要
  return true;
}

export function startTapDetection(onTap: (event: TapEvent) => void): void {
  stopTapDetection();
  activeCallback = onTap;
  lastTapAtMs = 0;
  refreshGeoNonBlocking();
}

export function stopTapDetection(): void {
  activeCallback = null;
}

/**
 * 待機画面の接続ボタン押下時に呼び出し、接触（マッチング要求）イベントを発火する。
 */
export function triggerManualTap(): boolean {
  if (!activeCallback) {
    return false;
  }
  const now = Date.now();
  if (now - lastTapAtMs < TAP_COOLDOWN_MS) {
    return false;
  }
  lastTapAtMs = now;
  const cb = activeCallback;
  cb(buildTapEvent());
  return true;
}

export const sensorReal: Partial<SensorModule> = {
  requestSensorPermission,
  startTapDetection,
  stopTapDetection,
};
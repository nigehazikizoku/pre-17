/**
 * @fileoverview 加速度センサー接触検知モジュールの本実装。
 *
 * 【責務】
 * - `requestSensorPermission`: iOS Safari（`DeviceMotionEvent.requestPermission()`）対応。
 *   送信側・受信側の両方で待機画面から呼び出される。拒否時は `false` を返す。
 * - `startTapDetection`: `devicemotion` リスナーを登録し、衝撃閾値＋クールダウン判定で
 *   `TapEvent({ timestamp, geo? })` を発火する。
 * - `stopTapDetection`: リスナーを確実に解除し二重発火を防ぐ。
 * - `triggerManualTap`: PC ブラウザや HTTP 環境でも本物の WebSocket 照合を試せる手動タップ補助。
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { TapEvent } from '../../shared/types';
import type { SensorModule } from './contracts';

// ============================================================================
// 【センサー感度の調整メモ】
// - 端末を軽く当てても反応しにくい場合（特に iPad など重い端末）は、
//   下の `LINEAR_ACCEL_THRESHOLD` と `GRAVITY_DELTA_THRESHOLD` の数値を下げてください。
//   （目安：標準スマホ=8〜11 / 軽めのコツン・iPad対応=5〜7 / 誤爆が多い場合は上げる）
// - `LINEAR_ACCEL_THRESHOLD`: 重力除去済み加速度（`e.acceleration`）が取れる端末で優先使用
// - `GRAVITY_DELTA_THRESHOLD`: 重力込み加速度（`e.accelerationIncludingGravity`）の差分判定
// - `TAP_COOLDOWN_MS`: 1回のコツンで二重送信しないための待ち時間（ミリ秒）
// ============================================================================

/**
 * 物理的な加速度センサー（コツン）による自動発火を有効にするフラグ。
 * 現在は「！」同時タップのみでマッチングするため false にしている。
 * 物理コツン検知を復活させたい場合は true に戻すだけでそのまま動作する。
 */
const ENABLE_MOTION_BUMP_DETECTION = false;

/** 線形加速度（重力除去済み）の接触検知閾値（m/s²） */
const LINEAR_ACCEL_THRESHOLD = 11;
/** 重力込み加速度の差分（ハイパス）接触検知閾値（m/s²） */
const GRAVITY_DELTA_THRESHOLD = 13;
/** 連続発火を防ぐクールダウン時間（ミリ秒） */
const TAP_COOLDOWN_MS = 700;

interface DeviceMotionEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

let activeCallback: ((event: TapEvent) => void) | null = null;
let motionListener: ((event: DeviceMotionEvent) => void) | null = null;
let lastTapAtMs = 0;
let prevGravityVec: { x: number; y: number; z: number } | null = null;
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

function emitTapIfReady(): boolean {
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

export async function requestSensorPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
    return true;
  }

  const dme = DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
  if (typeof dme.requestPermission === 'function') {
    try {
      const state = await dme.requestPermission();
      return state === 'granted';
    } catch {
      return false;
    }
  }

  // Android Chrome / PC ブラウザ等は明示的パーミッション不要
  return true;
}

export function startTapDetection(onTap: (event: TapEvent) => void): void {
  stopTapDetection();
  activeCallback = onTap;
  prevGravityVec = null;
  refreshGeoNonBlocking();

  if (typeof window === 'undefined' || !ENABLE_MOTION_BUMP_DETECTION) {
    return;
  }

  motionListener = (e: DeviceMotionEvent) => {
    const linear = e.acceleration;
    if (
      linear &&
      typeof linear.x === 'number' &&
      typeof linear.y === 'number' &&
      typeof linear.z === 'number'
    ) {
      const mag = Math.hypot(linear.x, linear.y, linear.z);
      if (mag >= LINEAR_ACCEL_THRESHOLD) {
        emitTapIfReady();
        return;
      }
    }

    const withG = e.accelerationIncludingGravity;
    if (
      withG &&
      typeof withG.x === 'number' &&
      typeof withG.y === 'number' &&
      typeof withG.z === 'number'
    ) {
      if (prevGravityVec) {
        const delta = Math.hypot(
          withG.x - prevGravityVec.x,
          withG.y - prevGravityVec.y,
          withG.z - prevGravityVec.z,
        );
        if (delta >= GRAVITY_DELTA_THRESHOLD) {
          emitTapIfReady();
        }
      }
      prevGravityVec = { x: withG.x, y: withG.y, z: withG.z };
    }
  };

  window.addEventListener('devicemotion', motionListener, { passive: true });
}

export function stopTapDetection(): void {
  if (typeof window !== 'undefined' && motionListener) {
    window.removeEventListener('devicemotion', motionListener);
  }
  motionListener = null;
  activeCallback = null;
  prevGravityVec = null;
}

/**
 * PC ブラウザや加速度センサー未対応環境でのβテスト用：手動で接触イベントを発火する。
 */
export function triggerManualTap(): boolean {
  if (!activeCallback) {
    return false;
  }
  lastTapAtMs = 0;
  return emitTapIfReady();
}

export const sensorReal: Partial<SensorModule> = {
  requestSensorPermission,
  startTapDetection,
  stopTapDetection,
};

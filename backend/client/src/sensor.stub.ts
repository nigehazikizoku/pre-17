/**
 * @fileoverview 加速度センサー接触検知モジュールのハリボテ（スタブ）。
 *
 * 【責務】
 * - センサー許可の擬似成功（`true`）と、接触検知コールバックの保持・解除を提供する
 * - PC ブラウザ上での動作確認用に、手動でタップイベントを発火できる `triggerDummyTap()` を提供する
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { TapEvent } from '../../shared/types';
import type { SensorModule } from './contracts';

let activeOnTap: ((event: TapEvent) => void) | null = null;

export async function requestSensorPermission(): Promise<boolean> {
  console.log('[sensor.stub] requestSensorPermission -> true');
  return true;
}

export function startTapDetection(onTap: (event: TapEvent) => void): void {
  console.log('[sensor.stub] startTapDetection');
  activeOnTap = onTap;
}

export function stopTapDetection(): void {
  console.log('[sensor.stub] stopTapDetection');
  activeOnTap = null;
}

/**
 * デバッグ・動作確認用：保持している `onTap` コールバックへ擬似的な接触イベントを発火する。
 */
export function triggerDummyTap(geo?: TapEvent['geo']): boolean {
  if (!activeOnTap) {
    console.warn('[sensor.stub] triggerDummyTap skipped: tap detection is not active');
    return false;
  }
  const event: TapEvent = geo
    ? { timestamp: Date.now(), geo }
    : { timestamp: Date.now() };
  console.log('[sensor.stub] triggerDummyTap', event);
  activeOnTap(event);
  return true;
}

export const sensorStub: SensorModule = {
  requestSensorPermission,
  startTapDetection,
  stopTapDetection,
};

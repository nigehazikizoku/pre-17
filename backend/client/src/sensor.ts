/**
 * @fileoverview 加速度センサー接触検知モジュールの本実装差し替え用ファイル。
 *
 * 【差し替え手順】
 * - 実装した関数を `sensorReal` オブジェクトに追加すると、`main.ts` の
 *   `{ ...sensorStub, ...sensorReal }` によって自動的にハリボテから本実装へ切り替わる。
 *
 * 【実装すべき内容（担当2）】
 * - `requestSensorPermission`: iOS Safari（`DeviceMotionEvent.requestPermission()`）対応。
 *   送信側・受信側の両方で待機画面から呼び出される。拒否時は `false` を返す。
 * - `startTapDetection`: `devicemotion` リスナーを登録し、衝撃閾値＋クールダウン判定で
 *   `TapEvent({ timestamp, geo? })` を発火する。
 * - `stopTapDetection`: リスナーを確実に解除し二重発火を防ぐ。
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `store` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { SensorModule } from './contracts';

export const sensorReal: Partial<SensorModule> = {
  // TODO: 実装できた関数からここへ追加して sensor.stub.ts を上書きする
  // async requestSensorPermission() { ... },
  // startTapDetection(onTap) { ... },
  // stopTapDetection() { ... },
};

/**
 * @fileoverview クライアント側エントリポイント（βテスト版：本実装モジュール＋簡易モバイルUI起動）。
 *
 * 【責務】
 * - `{ ...stub, ...real }` の形式で、全モジュール（`link` / `store` / `sensor` / `net`）を本実装で合成する
 * - βテスト用 UI（`uiBeta`）と手動接触テストトリガーを接続して `app.startApp()` を起動する
 */

import { createApp } from './app';
import type { LinkModule, NetModule, SensorModule, StoreModule } from './contracts';
import { linkStub } from './link.stub';
import { linkReal } from './link';
import { netStub } from './net.stub';
import { netReal } from './net';
import { sensorStub } from './sensor.stub';
import { sensorReal, triggerManualTap } from './sensor';
import { storeStub } from './store.stub';
import { storeReal } from './store';
import { bindManualTapTrigger, uiBeta } from './ui';

const link: LinkModule = { ...linkStub, ...linkReal };
const store: StoreModule = { ...storeStub, ...storeReal };
const sensor: SensorModule = { ...sensorStub, ...sensorReal };
const net: NetModule = { ...netStub, ...netReal };

// PC / HTTP テストでも本物の WebSocket マッチングを試せる手動接触ボタンを接続
bindManualTapTrigger(() => triggerManualTap());

const app = createApp({
  link,
  store,
  sensor,
  net,
  ui: uiBeta,
});

app.startApp();

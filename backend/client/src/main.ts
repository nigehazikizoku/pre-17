/**
 * @fileoverview クライアント側エントリポイント（ハリボテと本物の合成＆アプリ起動）。
 *
 * 【責務】
 * - `{ ...stub, ...real }` の形式で、各担当が実装した関数から順次ハリボテを上書きする
 * - 合成したモジュール群を `createApp` へ注入し、`app.startApp()` を起動する
 */

import { createApp } from './app';
import type { LinkModule, NetModule, SensorModule, StoreModule } from './contracts';
import { linkStub } from './link.stub';
import { linkReal } from './link';
import { netStub } from './net.stub';
import { netReal } from './net';
import { sensorStub, triggerDummyTap } from './sensor.stub';
import { sensorReal } from './sensor';
import { storeStub } from './store.stub';
import { storeReal } from './store';
import { bindDebugTapTrigger, uiStub } from './ui.stub';

const link: LinkModule = { ...linkStub, ...linkReal };
const store: StoreModule = { ...storeStub, ...storeReal };
const sensor: SensorModule = { ...sensorStub, ...sensorReal };
const net: NetModule = { ...netStub, ...netReal };

// ハリボテ UI の「擬似接触を発火」ボタンを sensor.stub に結線
bindDebugTapTrigger(() => triggerDummyTap());

const app = createApp({
  link,
  store,
  sensor,
  net,
  ui: uiStub,
});

app.startApp();

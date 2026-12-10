/**
 * @fileoverview クライアント側エントリポイント（βテスト版：本実装モジュール＋簡易モバイルUI起動）。
 *
 * 【責務】
 * - `{ ...stub, ...real }` の形式で、全モジュール（`link` / `store` / `sensor` / `net`）を本実装で合成する
 * - βテスト用 UI（`uiBeta`）と手動接触テストトリガーを接続して `app.startApp()` を起動する
 */

import './dial.css';
import { createApp } from '../../backend/client/src/app';
import type {
  LinkModule,
  NetModule,
  SensorModule,
  StoreModule,
} from '../../backend/client/src/contracts';
import { linkStub } from '../../backend/client/src/link.stub';
import { linkReal } from '../../backend/client/src/link';
import { netStub } from '../../backend/client/src/net.stub';
import { netReal } from '../../backend/client/src/net';
import { sensorStub } from '../../backend/client/src/sensor.stub';
import { sensorReal, triggerManualTap } from '../../backend/client/src/sensor';
import { storeStub } from '../../backend/client/src/store.stub';
import { storeReal } from '../../backend/client/src/store';
import { bindManualTapTrigger, hydrateInitialData, uiBeta } from './ui';

const link: LinkModule = { ...linkStub, ...linkReal };
const store: StoreModule = { ...storeStub, ...storeReal };
const sensor: SensorModule = { ...sensorStub, ...sensorReal };
const net: NetModule = { ...netStub, ...netReal };

// PC / HTTP テストでも本物の WebSocket マッチングを試せる手動接触ボタンを接続
bindManualTapTrigger(() => triggerManualTap());

// 起動時に端末内保存済み（localStorage）のリンク・プリセット・履歴を UI へ初期反映
hydrateInitialData(store.listItems(), store.listTemplates(), store.listHistory());

const app = createApp({
  link,
  store,
  sensor,
  net,
  ui: uiBeta,
});

app.startApp();

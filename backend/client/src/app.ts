/**
 * @fileoverview 進行役（オーケストレーター）：画面遷移と各モジュールの呼び出し順序を制御する。
 *
 * 【責務】
 * - `link` / `store` / `sensor` / `net` / `ui` を唯一集約して連携させる
 * - 各モジュール同士が直接依存しないよう、すべてのデータ受け渡しを本モジュール経由で行う
 * - 起動時に `ui.bindHandlers(handlers)` で操作の受け口を登録する
 */

import type {
  ContactItem,
  Role,
  SafeLink,
  Session,
  SharePayload,
  TapEvent,
  Template,
} from '../../shared/types';
import type {
  LinkModule,
  NetModule,
  SaveItemInput,
  SensorModule,
  StoreModule,
  UiHandlers,
  UiModule,
} from './contracts';

export interface AppDependencies {
  link: LinkModule;
  store: StoreModule;
  sensor: SensorModule;
  net: NetModule;
  ui: UiModule;
}

export interface AppController extends UiHandlers {
  startApp: () => void;
  buildPayload: (items: ContactItem[]) => SharePayload;
  handleTap: (event: TapEvent) => Promise<void>;
  handleReceive: (raw: unknown) => void;
}

/**
 * 重複する連絡先項目を除いて送信用の `SharePayload` を生成する。
 */
export function buildPayload(items: ContactItem[]): SharePayload {
  const seen = new Set<string>();
  const uniqueItems: SharePayload['items'] = [];

  for (const item of items) {
    const key = `${item.type}:${item.value.trim()}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    uniqueItems.push({
      type: item.type,
      label: item.label,
      value: item.value,
    });
  }

  return {
    version: 1,
    items: uniqueItems,
  };
}

/**
 * 依存モジュールを受け取り、`AppController` を生成する。
 */
export function createApp(deps: AppDependencies): AppController {
  const { link, store, sensor, net, ui } = deps;

  let pendingRole: Role | null = null;
  let currentRole: Role | null = null;
  let pendingPayload: SharePayload | null = null;
  let activeSession: Session | null = null;
  let isProcessingTap = false;
  let exchangeSendDone = false;
  let exchangeReceiveDone = false;
  /** キャンセル・切断・再待機と非同期処理の競合を防ぐ世代トークン */
  let standbyToken = 0;

  function resetInternalState(): void {
    standbyToken += 1;
    pendingRole = null;
    currentRole = null;
    pendingPayload = null;
    activeSession = null;
    isProcessingTap = false;
    exchangeSendDone = false;
    exchangeReceiveDone = false;
  }

  function cleanupStandby(): void {
    sensor.stopTapDetection();
    net.leaveStandby();
    resetInternalState();
  }

  function handleDisconnect(): void {
    if (currentRole === null && activeSession === null) {
      return;
    }
    sensor.stopTapDetection();
    resetInternalState();
    ui.showError('DISCONNECTED');
  }

  function onFindDevice(): void {
    ui.showRoleSelect();
  }

  async function onSelectRole(role: Role): Promise<void> {
    if (role === 'exchange' || role === 'sender') {
      pendingRole = role;
      const items = store.listItems();
      const templates = store.listTemplates();
      ui.showItemPicker(items, templates);
      return;
    }

    cleanupStandby();
    const token = standbyToken;
    currentRole = 'receiver';
    pendingPayload = null;

    const standbyResult = await net.enterStandby('receiver', handleReceive, handleDisconnect);
    if (token !== standbyToken) {
      return;
    }
    if (!standbyResult.ok) {
      resetInternalState();
      ui.showError(standbyResult.error);
      return;
    }

    ui.showWaitingReceive();
    sensor.startTapDetection((event) => {
      void handleTap(event);
    });
  }

  async function onRequestSensorPermission(): Promise<boolean> {
    // ボタンタップ接続ではセンサー許可エラー（PERMISSION_DENIED）を発生させない
    return sensor.requestSensorPermission();
  }

  async function onSelectItems(itemIds: string[], templateIds?: string[]): Promise<void> {
    const resolvedItems = store.resolveItems(itemIds, templateIds);
    const rawPayload = buildPayload(resolvedItems);
    const validated = link.sanitizePayload(rawPayload);
    if (!validated.ok) {
      ui.showError(validated.error);
      return;
    }

    const payload: SharePayload = {
      version: 1,
      items: validated.data.map(({ type, label, value }) => ({
        type,
        label,
        value,
      })),
    };

    const targetRole: Role = pendingRole === 'sender' ? 'sender' : 'exchange';
    cleanupStandby();
    const token = standbyToken;
    currentRole = targetRole;
    pendingPayload = payload;
    exchangeSendDone = false;
    exchangeReceiveDone = false;

    const standbyResult = await net.enterStandby(targetRole, handleReceive, handleDisconnect);
    if (token !== standbyToken) {
      return;
    }
    if (!standbyResult.ok) {
      resetInternalState();
      ui.showError(standbyResult.error);
      return;
    }

    if (targetRole === 'exchange') {
      ui.showReadyToExchange();
    } else {
      ui.showReadyToSend();
    }
    sensor.startTapDetection((event) => {
      void handleTap(event);
    });
  }

  async function handleTap(event: TapEvent): Promise<void> {
    if (isProcessingTap || currentRole === null) {
      return;
    }

    const token = standbyToken;
    isProcessingTap = true;

    const matchResult = await net.notifyTapAndMatch(event);
    if (token !== standbyToken) {
      return;
    }
    if (!matchResult.ok) {
      isProcessingTap = false;
      ui.showError(matchResult.error);
      return;
    }

    const session = matchResult.data;
    activeSession = session;
    // マッチング成立後は役割を問わず再タップ受付を停止し、二重実行を防ぐ
    sensor.stopTapDetection();

    if (session.role === 'exchange' || session.role === 'sender') {
      const payloadToSend = pendingPayload;
      if (!payloadToSend) {
        cleanupStandby();
        ui.showError('SEND_FAILED');
        return;
      }

      const validatedPayload = link.sanitizePayload(payloadToSend);
      if (!validatedPayload.ok) {
        cleanupStandby();
        ui.showError(validatedPayload.error);
        return;
      }

      const sendResult = await net.sendPayload(session, payloadToSend);
      // 以下、既存実装そのまま
      if (token !== standbyToken) {
        return;
      }
      isProcessingTap = false;

      if (!sendResult.ok) {
        cleanupStandby();
        ui.showError(sendResult.error);
        return;
      }

      // 送信成功後にのみ完了演出を表示（相互交換で先に受信画面へ遷移済みなら上書きしない）
      if (!exchangeReceiveDone) {
        ui.playSendAnimation();
      }

      if (session.role === 'sender') {
        cleanupStandby();
        return;
      }

      // 相互交換：送信完了を記録し、相手からの受信も完了していれば待機を終了する
      exchangeSendDone = true;
      if (exchangeReceiveDone) {
        cleanupStandby();
      }
      return;
    }

    // 片方向受信側：マッチング成立後、net 経由で handleReceive が呼ばれるのを待つ
    isProcessingTap = false;
  }

  function handleReceive(raw: unknown): void {
    if (currentRole === null) {
      return;
    }

    sensor.stopTapDetection();

    const sanitizedResult = link.sanitizePayload(raw);
    if (!sanitizedResult.ok) {
      cleanupStandby();
      ui.showError(sanitizedResult.error);
      return;
    }

    const historyResult = store.addHistory(sanitizedResult.data);
    if (!historyResult.ok) {
      cleanupStandby();
      ui.showError(historyResult.error);
      return;
    }

    ui.playReceiveAnimation();
    ui.showReceivedLinks(sanitizedResult.data);

    if (currentRole === 'exchange' && !exchangeSendDone) {
      // 相互交換：自分の sendPayload 完了を待ってからソケットを閉じる
      exchangeReceiveDone = true;
      return;
    }

    cleanupStandby();
  }
      

  function onOpenLink(safeLink: SafeLink): void {
    const confirmed = ui.confirmOpenLink(safeLink);
    if (!confirmed) {
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(safeLink.value, '_blank', 'noopener,noreferrer');
    }
  }

  function onCancel(): void {
    cleanupStandby();
    ui.showHome();
  }

  function onOpenEditor(): void {
    const items = store.listItems();
    const templates = store.listTemplates();
    ui.showEditor(items, templates);
  }

  function onSaveItem(itemInput: SaveItemInput): void {
    const normalizedValue = link.normalizeInput(
      itemInput.type,
      itemInput.service,
      itemInput.value,
    );
    const validated = link.validateLink(normalizedValue);
    if (!validated.ok) {
      ui.showError(validated.error);
      return;
    }

    const item: ContactItem = {
      id: itemInput.id ?? `item-${Date.now()}`,
      type: itemInput.type,
      label: itemInput.label,
      value: normalizedValue,
    };

    const saveResult = store.saveItem(item);
    if (!saveResult.ok) {
      ui.showError(saveResult.error);
      return;
    }

    ui.showEditor(store.listItems(), store.listTemplates());
  }

  function onDeleteItem(itemId: string): void {
    const deleteResult = store.deleteItem(itemId);
    if (!deleteResult.ok) {
      ui.showError(deleteResult.error);
      return;
    }

    ui.showEditor(store.listItems(), store.listTemplates());
  }

  function onOpenHistory(): void {
    const records = store.listHistory();
    ui.showHistory(records);
  }

  function onSaveTemplate(template: Template): void {
    const trimmedName = template.name.trim();
    const validIds = store.resolveItems(template.itemIds).map((item) => item.id);
    if (!trimmedName || validIds.length === 0) {
      ui.showError('INVALID_LINK');
      return;
    }

    const saveResult = store.saveTemplate({
      id: template.id || `preset-${Date.now()}`,
      name: trimmedName,
      itemIds: validIds,
    });
    if (!saveResult.ok) {
      ui.showError(saveResult.error);
      return;
    }
    ui.showEditor(store.listItems(), store.listTemplates());
  }

  function onDeleteTemplate(templateId: string): void {
    const deleteResult = store.deleteTemplate(templateId);
    if (!deleteResult.ok) {
      ui.showError(deleteResult.error);
      return;
    }
    ui.showEditor(store.listItems(), store.listTemplates());
  }

  const handlers: UiHandlers = {
    onFindDevice,
    onSelectRole,
    onRequestSensorPermission,
    onSelectItems,
    onOpenLink,
    onCancel,
    onOpenEditor,
    onSaveItem,
    onDeleteItem,
    onOpenHistory,
    onSaveTemplate,
    onDeleteTemplate,
  };

  function startApp(): void {
    ui.bindHandlers(handlers);
    ui.showHome();
  }

  return {
    startApp,
    buildPayload,
    handleTap,
    handleReceive,
    ...handlers,
  };
}
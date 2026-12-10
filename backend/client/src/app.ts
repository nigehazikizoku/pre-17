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
  let awaitingConfirm = false;
  let bufferedReceiveRaw: unknown = undefined;
  let hasBufferedReceive = false;
  let exchangeSendDone = false;
  let exchangeReceiveDone = false;

  function resetInternalState(): void {
    pendingRole = null;
    currentRole = null;
    pendingPayload = null;
    activeSession = null;
    isProcessingTap = false;
    awaitingConfirm = false;
    bufferedReceiveRaw = undefined;
    hasBufferedReceive = false;
    exchangeSendDone = false;
    exchangeReceiveDone = false;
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

    pendingRole = null;
    currentRole = 'receiver';
    pendingPayload = null;
    const standbyResult = await net.enterStandby('receiver', handleReceive, handleDisconnect);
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
    const granted = await sensor.requestSensorPermission();
    if (!granted) {
      ui.showError('PERMISSION_DENIED');
    }
    return granted;
  }

  async function onSelectItems(itemIds: string[], templateIds?: string[]): Promise<void> {
    // 空配列指定時は「受信のみ（空データ送信）」として receiver ロールで待機登録する
    if (itemIds.length === 0 && (!templateIds || templateIds.length === 0)) {
      await onSelectRole('receiver');
      return;
    }

    const resolvedItems = store.resolveItems(itemIds, templateIds);
    const payload = buildPayload(resolvedItems);
    if (payload.items.length === 0) {
      await onSelectRole('receiver');
      return;
    }

    const targetRole: Role = pendingRole === 'sender' ? 'sender' : 'exchange';
    currentRole = targetRole;
    pendingPayload = payload;
    awaitingConfirm = false;
    bufferedReceiveRaw = undefined;
    hasBufferedReceive = false;
    exchangeSendDone = false;
    exchangeReceiveDone = false;

    const standbyResult = await net.enterStandby(targetRole, handleReceive, handleDisconnect);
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

  function processReceivedPayload(raw: unknown): void {
    sensor.stopTapDetection();

    const effectiveRole = activeSession?.role ?? currentRole;

    const sanitizedResult = link.sanitizePayload(raw);
    if (!sanitizedResult.ok) {
      ui.showError(sanitizedResult.error);
      if (effectiveRole !== 'exchange' || exchangeSendDone) {
        net.leaveStandby();
        resetInternalState();
      } else {
        exchangeReceiveDone = true;
      }
      return;
    }

    const historyResult = store.addHistory(sanitizedResult.data);
    if (!historyResult.ok) {
      ui.showError(historyResult.error);
      if (effectiveRole !== 'exchange' || exchangeSendDone) {
        net.leaveStandby();
        resetInternalState();
      } else {
        exchangeReceiveDone = true;
      }
      return;
    }

    ui.playReceiveAnimation();
    ui.showReceivedLinks(sanitizedResult.data);

    if (effectiveRole === 'exchange' && !exchangeSendDone) {
      // 相互交換：自分の sendPayload 完了を待ってからソケットを閉じる
      exchangeReceiveDone = true;
      return;
    }

    net.leaveStandby();
    resetInternalState();
  }

  async function executeSessionSend(session: Session): Promise<void> {
    if (session.role === 'exchange' || session.role === 'sender') {
      const payloadToSend = pendingPayload;
      if (!payloadToSend) {
        isProcessingTap = false;
        ui.showError('SEND_FAILED');
        return;
      }

      sensor.stopTapDetection();
      if (!exchangeReceiveDone && !hasBufferedReceive) {
        ui.playSendAnimation();
      }

      const sendResult = await net.sendPayload(session, payloadToSend);
      isProcessingTap = false;

      if (!sendResult.ok) {
        ui.showError(sendResult.error);
        if (session.role === 'exchange') {
          net.leaveStandby();
          resetInternalState();
        }
        return;
      }

      if (session.role === 'sender') {
        // 片方向送信完了後は待機状態を片付ける
        net.leaveStandby();
        resetInternalState();
        return;
      }

      // 相互交換：自分の送信完了を記録し、相手からの受信も完了していれば片付ける
      exchangeSendDone = true;
      if (hasBufferedReceive) {
        const raw = bufferedReceiveRaw;
        bufferedReceiveRaw = undefined;
        hasBufferedReceive = false;
        processReceivedPayload(raw);
        return;
      }
      if (exchangeReceiveDone) {
        net.leaveStandby();
        resetInternalState();
      }
      return;
    }

    // 片方向受信側：既に届いているペイロードがあれば即座に反映し、未着なら受信を待つ
    isProcessingTap = false;
    if (hasBufferedReceive) {
      const raw = bufferedReceiveRaw;
      bufferedReceiveRaw = undefined;
      hasBufferedReceive = false;
      processReceivedPayload(raw);
    }
  }

  async function handleTap(event: TapEvent): Promise<void> {
    if (isProcessingTap || awaitingConfirm) {
      return;
    }
    isProcessingTap = true;

    const matchResult = await net.notifyTapAndMatch(event);
    if (!matchResult.ok) {
      isProcessingTap = false;
      ui.showError(matchResult.error);
      return;
    }

    const session = matchResult.data;
    activeSession = session;

    // 確認画面フックを持つ UI では、セッションを維持したままユーザーの確認→送信操作を待つ
    if (ui.showMatchConfirm) {
      sensor.stopTapDetection();
      isProcessingTap = false;
      awaitingConfirm = true;
      ui.showMatchConfirm(session);
      return;
    }

    await executeSessionSend(session);
  }

  async function onConfirmSend(): Promise<void> {
    if (!activeSession || !awaitingConfirm) {
      return;
    }
    awaitingConfirm = false;
    await executeSessionSend(activeSession);
  }

  function handleReceive(raw: unknown): void {
    if (awaitingConfirm) {
      // 確認・発射操作が完了するまで一時保持し、キャンセル時は破棄する
      bufferedReceiveRaw = raw;
      hasBufferedReceive = true;
      return;
    }
    processReceivedPayload(raw);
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
    sensor.stopTapDetection();
    net.leaveStandby();
    resetInternalState();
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
    onConfirmSend,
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

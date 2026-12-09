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

  let currentRole: Role | null = null;
  let pendingPayload: SharePayload | null = null;
  let activeSession: Session | null = null;
  let isProcessingTap = false;

  function resetInternalState(): void {
    currentRole = null;
    pendingPayload = null;
    activeSession = null;
    isProcessingTap = false;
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
    if (role === 'sender') {
      const items = store.listItems();
      const templates = store.listTemplates();
      ui.showItemPicker(items, templates);
      return;
    }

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
    const resolvedItems = store.resolveItems(itemIds, templateIds);
    const payload = buildPayload(resolvedItems);
    if (payload.items.length === 0) {
      ui.showError('INVALID_LINK');
      return;
    }

    currentRole = 'sender';
    pendingPayload = payload;

    const standbyResult = await net.enterStandby('sender', handleReceive, handleDisconnect);
    if (!standbyResult.ok) {
      resetInternalState();
      ui.showError(standbyResult.error);
      return;
    }

    ui.showReadyToSend();
    sensor.startTapDetection((event) => {
      void handleTap(event);
    });
  }

  async function handleTap(event: TapEvent): Promise<void> {
    if (isProcessingTap) {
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

    if (session.role === 'sender') {
      const payloadToSend = pendingPayload;
      if (!payloadToSend) {
        isProcessingTap = false;
        ui.showError('SEND_FAILED');
        return;
      }

      ui.playSendAnimation();
      const sendResult = await net.sendPayload(session, payloadToSend);
      sensor.stopTapDetection();
      isProcessingTap = false;

      if (!sendResult.ok) {
        ui.showError(sendResult.error);
        return;
      }

      // 送信完了後は待機状態を片付ける
      net.leaveStandby();
      resetInternalState();
      return;
    }

    // 受信側：マッチング成立後、net 経由で handleReceive が呼ばれるのを待つ
    isProcessingTap = false;
  }

  function handleReceive(raw: unknown): void {
    sensor.stopTapDetection();

    const sanitizedResult = link.sanitizePayload(raw);
    if (!sanitizedResult.ok) {
      ui.showError(sanitizedResult.error);
      return;
    }

    const historyResult = store.addHistory(sanitizedResult.data);
    if (!historyResult.ok) {
      ui.showError(historyResult.error);
      return;
    }

    ui.playReceiveAnimation();
    ui.showReceivedLinks(sanitizedResult.data);

    net.leaveStandby();
    resetInternalState();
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
    const saveResult = store.saveTemplate(template);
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

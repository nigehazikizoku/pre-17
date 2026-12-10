/**
 * @fileoverview クライアント側各モジュールのインターフェース契約定義。
 *
 * 【責務】
 * - `link` / `store` / `sensor` / `net` / `ui` が満たすべき関数シグネチャを定義する
 * - 各モジュールが互いに import し合ったり、`ui.stub.ts` が `app.ts` を import したりせずに
 *   疎結合を保つための型契約のみを置く
 */

import type {
  ContactItem,
  ErrorCode,
  ReceivedRecord,
  Result,
  Role,
  SafeLink,
  Session,
  SharePayload,
  TapEvent,
  Template,
} from '../../shared/types';

/** 連絡先保存時の入力型（id 未指定時は新規作成） */
export interface SaveItemInput {
  id?: string;
  type: ContactItem['type'];
  service?: string;
  label: string;
  value: string;
}

/** `link` モジュールの契約 */
export interface LinkModule {
  validateLink(value: string): Result<string>;
  sanitizePayload(raw: unknown): Result<SafeLink[]>;
  normalizeInput(
    type: ContactItem['type'],
    service: string | undefined,
    input: string,
  ): string;
}

/** `store` モジュールの契約 */
export interface StoreModule {
  listItems(): ContactItem[];
  resolveItems(itemIds: string[], templateIds?: string[]): ContactItem[];
  saveItem(item: ContactItem): Result<ContactItem>;
  deleteItem(itemId: string): Result;
  addHistory(links: SafeLink[]): Result<ReceivedRecord>;
  listHistory(): ReceivedRecord[];
  listTemplates(): Template[];
  saveTemplate(template: Template): Result<Template>;
  deleteTemplate(templateId: string): Result;
}

/** `sensor` モジュールの契約 */
export interface SensorModule {
  requestSensorPermission(): Promise<boolean>;
  startTapDetection(onTap: (event: TapEvent) => void): void;
  stopTapDetection(): void;
}

/** `net` モジュールの契約 */
export interface NetModule {
  enterStandby(
    role: Role,
    onPayload: (raw: unknown) => void,
    onClose: () => void,
  ): Promise<Result>;
  notifyTapAndMatch(event: TapEvent): Promise<Result<Session>>;
  sendPayload(session: Session, payload: SharePayload): Promise<Result>;
  leaveStandby(): void;
}

/** `app` が `ui.bindHandlers(handlers)` で UI 側へ渡す操作ハンドラ一覧 */
export interface UiHandlers {
  onFindDevice: () => void;
  onSelectRole: (role: Role) => void | Promise<void>;
  onRequestSensorPermission: () => Promise<boolean>;
  onSelectItems: (itemIds: string[], templateIds?: string[]) => void | Promise<void>;
  onConfirmSend?: () => void | Promise<void>;
  onOpenLink: (link: SafeLink) => void;
  onCancel: () => void;
  onOpenEditor: () => void;
  onSaveItem: (itemInput: SaveItemInput) => void;
  onDeleteItem: (itemId: string) => void;
  onOpenHistory: () => void;
  onSaveTemplate: (template: Template) => void;
  onDeleteTemplate: (templateId: string) => void;
}

/** `ui` モジュールの契約（フロントエンド班との境界） */
export interface UiModule {
  bindHandlers(handlers: UiHandlers): void;
  showHome(): void;
  showRoleSelect(): void;
  showReadyToExchange(): void;
  showReadyToSend(): void;
  showWaitingReceive(): void;
  showMatchConfirm?: (session: Session) => void;
  showEditor(items: ContactItem[], templates: Template[]): void;
  showItemPicker(items: ContactItem[], templates: Template[]): void;
  playSendAnimation(): void;
  playReceiveAnimation(): void;
  showReceivedLinks(links: SafeLink[]): void;
  confirmOpenLink(link: SafeLink): boolean;
  showHistory(records: ReceivedRecord[]): void;
  showError(error: ErrorCode): void;
}

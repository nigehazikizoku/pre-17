/**
 * @fileoverview フロントエンド班の代わりとなる動作確認用ハリボテ UI。
 *
 * 【責務】
 * - 設計書にある全 `ui` メソッドを実装し、呼び出しログをコンソールへ出力する
 * - PC ブラウザ上で画面状態と各ハンドラ（役割選択・項目選択・擬似接触発火・リンク開く・
 *   キャンセル・編集・履歴表示）を操作テストできる簡易 HTML を `#app` に描画する
 *
 * 【疎結合ルール（厳守）】
 * - `app.ts` を絶対に import しないこと。
 * - 操作ハンドラは `bindHandlers(handlers)` 経由で受け取ったものだけを呼び出す。
 */

import type {
  ContactItem,
  ErrorCode,
  ReceivedRecord,
  SafeLink,
  Template,
} from '../../backend/shared/types';
import type { UiHandlers, UiModule } from '../../backend/client/src/contracts';

type ScreenName =
  | 'home'
  | 'roleSelect'
  | 'itemPicker'
  | 'readyToExchange'
  | 'readyToSend'
  | 'waitingReceive'
  | 'receivedLinks'
  | 'editor'
  | 'history';

let boundHandlers: UiHandlers | null = null;
let debugTapTrigger: (() => boolean) | null = null;

let currentScreen: ScreenName = 'home';
let currentItems: ContactItem[] = [];
let currentTemplates: Template[] = [];
let currentReceivedLinks: SafeLink[] = [];
let currentHistory: ReceivedRecord[] = [];
let lastNotice: string | null = null;
let lastError: ErrorCode | null = null;

/**
 * `main.ts` からデバッグ用の擬似接触発火関数を差し込むための補助フック。
 * （`ui.stub.ts` 自体は `sensor.stub.ts` や `app.ts` を import しない）
 */
export function bindDebugTapTrigger(trigger: () => boolean): void {
  debugTapTrigger = trigger;
}

function getRoot(): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  return document.getElementById('app');
}

function createButton(
  label: string,
  onClick: () => void,
  variant: 'default' | 'primary' | 'danger' = 'default',
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (variant !== 'default') {
    button.className = variant;
  }
  button.addEventListener('click', onClick);
  return button;
}

function render(): void {
  const root = getRoot();
  if (!root) {
    return;
  }
  root.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'card';
  const title = document.createElement('h1');
  title.style.margin = '0 0 8px 0';
  title.style.fontSize = '20px';
  title.textContent = 'Bump Share — Backend Stub UI';
  const screenBadge = document.createElement('div');
  screenBadge.textContent = `現在の画面状態: ${currentScreen}`;
  header.append(title, screenBadge);
  root.appendChild(header);

  if (lastNotice) {
    const noticeEl = document.createElement('div');
    noticeEl.className = 'status-bar';
    noticeEl.textContent = lastNotice;
    root.appendChild(noticeEl);
  }

  if (lastError) {
    const errorEl = document.createElement('div');
    errorEl.className = 'error-bar';
    errorEl.textContent = `エラー発生: ${lastError}`;
    root.appendChild(errorEl);
  }

  const card = document.createElement('div');
  card.className = 'card';
  root.appendChild(card);

  const handlers = boundHandlers;
  if (!handlers) {
    card.textContent = 'handlers が未バインドです（bindHandlers 未実行）';
    return;
  }

  switch (currentScreen) {
    case 'home': {
      const heading = document.createElement('h2');
      heading.textContent = 'ホーム画面';
      const row = document.createElement('div');
      row.className = 'row';
      row.append(
        createButton('端末を探す (onFindDevice)', () => handlers.onFindDevice(), 'primary'),
        createButton('連絡先を編集 (onOpenEditor)', () => handlers.onOpenEditor()),
        createButton('履歴を見る (onOpenHistory)', () => handlers.onOpenHistory()),
      );
      card.append(heading, row);
      break;
    }

    case 'roleSelect': {
      const heading = document.createElement('h2');
      heading.textContent = '役割選択';
      const row = document.createElement('div');
      row.className = 'row';
      row.append(
        createButton('相互交換 (exchange)', () => void handlers.onSelectRole('exchange'), 'primary'),
        createButton('送信側 (sender)', () => void handlers.onSelectRole('sender')),
        createButton('受信側 (receiver)', () => void handlers.onSelectRole('receiver')),
        createButton('キャンセル (onCancel)', () => handlers.onCancel(), 'danger'),
      );
      card.append(heading, row);
      break;
    }

    case 'itemPicker': {
      const heading = document.createElement('h2');
      heading.textContent = '送る項目を選択（マッチング前）';
      const selectedIds = new Set(currentItems.map((item) => item.id));

      const list = document.createElement('ul');
      for (const item of currentItems) {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            selectedIds.add(item.id);
          } else {
            selectedIds.delete(item.id);
          }
        });
        label.append(checkbox, ` [${item.type}] ${item.label} (${item.value})`);
        li.appendChild(label);
        list.appendChild(li);
      }

      const row = document.createElement('div');
      row.className = 'row';
      row.append(
        createButton(
          '選択して送信待機へ (onSelectItems)',
          () => void handlers.onSelectItems(Array.from(selectedIds)),
          'primary',
        ),
        createButton('キャンセル (onCancel)', () => handlers.onCancel(), 'danger'),
      );
      card.append(heading, list, row);
      break;
    }

    case 'readyToExchange':
    case 'readyToSend':
    case 'waitingReceive': {
      const heading = document.createElement('h2');
      heading.textContent =
        currentScreen === 'readyToExchange'
          ? '相互交換待機中（端末を接触させてください）'
          : currentScreen === 'readyToSend'
            ? '送信待機中（端末を接触させてください）'
            : '受信待機中（端末を接触させてください）';
      const note = document.createElement('p');
      note.textContent =
        'PC テストでは「擬似接触を発火」ボタンを押すと sensor.stub の onTap が発火します。';
      const row = document.createElement('div');
      row.className = 'row';
      row.append(
        createButton('センサー許可テスト (onRequestSensorPermission)', () => {
          void handlers.onRequestSensorPermission().then((granted) => {
            lastNotice = `センサー許可結果: ${granted ? '許可' : '拒否'}`;
            render();
          });
        }),
        createButton(
          '擬似接触を発火 (triggerDummyTap)',
          () => {
            if (!debugTapTrigger) {
              lastNotice = 'debugTapTrigger が未設定です';
              render();
              return;
            }
            const fired = debugTapTrigger();
            if (!fired) {
              lastNotice = '接触監視が停止中のため発火できませんでした';
              render();
            }
          },
          'primary',
        ),
        createButton('キャンセル (onCancel)', () => handlers.onCancel(), 'danger'),
      );
      card.append(heading, note, row);
      break;
    }

    case 'receivedLinks': {
      const heading = document.createElement('h2');
      heading.textContent = '受信した連絡先リンク';
      const list = document.createElement('ul');
      for (const link of currentReceivedLinks) {
        const li = document.createElement('li');
        li.textContent = `[${link.type}] ${link.label} (${link.domain}) `;
        li.appendChild(
          createButton('開く (onOpenLink)', () => handlers.onOpenLink(link), 'primary'),
        );
        list.appendChild(li);
      }
      const row = document.createElement('div');
      row.className = 'row';
      row.append(createButton('ホームへ戻る (onCancel)', () => handlers.onCancel()));
      card.append(heading, list, row);
      break;
    }

    case 'editor': {
      const heading = document.createElement('h2');
      heading.textContent = `連絡先編集 (登録数: ${currentItems.length} / テンプレ数: ${currentTemplates.length})`;

      const list = document.createElement('ul');
      for (const item of currentItems) {
        const li = document.createElement('li');
        li.textContent = `[${item.type}] ${item.label}: ${item.value} `;
        li.appendChild(
          createButton('削除 (onDeleteItem)', () => handlers.onDeleteItem(item.id), 'danger'),
        );
        list.appendChild(li);
      }

      const formRow = document.createElement('div');
      formRow.className = 'row';
      const typeSelect = document.createElement('select');
      for (const t of ['sns', 'url', 'phone', 'email'] as const) {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = t;
        typeSelect.appendChild(opt);
      }
      const labelInput = document.createElement('input');
      labelInput.placeholder = 'ラベル (例: GitHub)';
      labelInput.value = 'GitHub';
      const valueInput = document.createElement('input');
      valueInput.placeholder = 'URL / 連絡先';
      valueInput.value = 'https://github.com/example';

      const saveBtn = createButton(
        '追加保存 (onSaveItem)',
        () => {
          handlers.onSaveItem({
            type: typeSelect.value as ContactItem['type'],
            label: labelInput.value,
            value: valueInput.value,
          });
        },
        'primary',
      );
      formRow.append(typeSelect, labelInput, valueInput, saveBtn);

      const navRow = document.createElement('div');
      navRow.className = 'row';
      navRow.append(createButton('ホームへ戻る (onCancel)', () => handlers.onCancel()));

      card.append(heading, list, formRow, navRow);
      break;
    }

    case 'history': {
      const heading = document.createElement('h2');
      heading.textContent = `受信履歴 (${currentHistory.length} 件)`;

      if (currentHistory.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = '履歴はまだありません（store.stub.ts は空配列を返します）。';
        card.append(heading, empty);
      } else {
        const list = document.createElement('ul');
        for (const record of currentHistory) {
          const li = document.createElement('li');
          li.textContent = `${record.receivedAt} — ${record.links.length} 件のリンク`;
          list.appendChild(li);
        }
        card.append(heading, list);
      }

      const row = document.createElement('div');
      row.className = 'row';
      row.append(createButton('ホームへ戻る (onCancel)', () => handlers.onCancel()));
      card.appendChild(row);
      break;
    }
  }
}

export function bindHandlers(handlers: UiHandlers): void {
  console.log('[ui.stub] bindHandlers', Object.keys(handlers));
  boundHandlers = handlers;
}

export function showHome(): void {
  console.log('[ui.stub] showHome');
  currentScreen = 'home';
  lastError = null;
  render();
}

export function showRoleSelect(): void {
  console.log('[ui.stub] showRoleSelect');
  currentScreen = 'roleSelect';
  lastError = null;
  render();
}

export function showReadyToExchange(): void {
  console.log('[ui.stub] showReadyToExchange');
  currentScreen = 'readyToExchange';
  lastError = null;
  render();
}

export function showReadyToSend(): void {
  console.log('[ui.stub] showReadyToSend');
  currentScreen = 'readyToSend';
  lastError = null;
  render();
}

export function showWaitingReceive(): void {
  console.log('[ui.stub] showWaitingReceive');
  currentScreen = 'waitingReceive';
  lastError = null;
  render();
}

export function showEditor(items: ContactItem[], templates: Template[]): void {
  console.log('[ui.stub] showEditor', { items, templates });
  currentScreen = 'editor';
  currentItems = items;
  currentTemplates = templates;
  lastError = null;
  render();
}

export function showItemPicker(items: ContactItem[], templates: Template[]): void {
  console.log('[ui.stub] showItemPicker', { items, templates });
  currentScreen = 'itemPicker';
  currentItems = items;
  currentTemplates = templates;
  lastError = null;
  render();
}

export function playSendAnimation(): void {
  console.log('[ui.stub] playSendAnimation');
  lastNotice = '送信演出を再生しました（playSendAnimation）';
  render();
}

export function playReceiveAnimation(): void {
  console.log('[ui.stub] playReceiveAnimation');
  lastNotice = '受信演出を再生しました（playReceiveAnimation）';
  render();
}

export function showReceivedLinks(links: SafeLink[]): void {
  console.log('[ui.stub] showReceivedLinks', { links });
  currentScreen = 'receivedLinks';
  currentReceivedLinks = links;
  lastError = null;
  render();
}

export function confirmOpenLink(link: SafeLink): boolean {
  console.log('[ui.stub] confirmOpenLink', { link });
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm(`${link.label} (${link.domain}) を開きますか？`);
  }
  return true;
}

export function showHistory(records: ReceivedRecord[]): void {
  console.log('[ui.stub] showHistory', { records });
  currentScreen = 'history';
  currentHistory = records;
  lastError = null;
  render();
}

export function showError(error: ErrorCode): void {
  console.log('[ui.stub] showError', { error });
  lastError = error;
  render();
}

export const uiStub: UiModule = {
  bindHandlers,
  showHome,
  showRoleSelect,
  showReadyToExchange,
  showReadyToSend,
  showWaitingReceive,
  showEditor,
  showItemPicker,
  playSendAnimation,
  playReceiveAnimation,
  showReceivedLinks,
  confirmOpenLink,
  showHistory,
  showError,
};

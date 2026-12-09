/**
 * @fileoverview βテスト用フロントエンド UI（モバイル／PC 両対応の簡易 UI）。
 *
 * 【責務】
 * - `UiModule` 契約を満たし、スマホ 2 台および PC 2 タブで実際に一括交換を試せる画面を提供する
 * - 送信側・受信側の両待機画面に iOS Safari 用センサー許可ボタンと手動接触テストボタンを配置する
 *
 * 【疎結合ルール（厳守）】
 * - `app.ts` や他モジュールを一切 import しない。
 * - すべての操作は `bindHandlers(handlers)` 経由で受け取ったハンドラのみを呼び出す。
 */

import type {
  ContactItem,
  ErrorCode,
  ReceivedRecord,
  SafeLink,
  Template,
} from '../../shared/types';
import type { UiHandlers, UiModule } from './contracts';

type ScreenName =
  | 'home'
  | 'roleSelect'
  | 'itemPicker'
  | 'readyToSend'
  | 'waitingReceive'
  | 'receivedLinks'
  | 'editor'
  | 'history';

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  INVALID_LINK: 'リンク形式が不正です（https://, tel:, mailto: のみ利用できます）',
  PERMISSION_DENIED: '加速度センサーの許可が拒否されました。ブラウザ設定を確認するか手動ボタンをお試しください。',
  MATCH_TIMEOUT: '相手とタイミングが合いませんでした。もう一度同時に端末を当ててください。',
  SEND_FAILED: 'データ送信に失敗しました。再度お試しください。',
  DISCONNECTED: 'サーバーとの接続が切れました。ネットワークとサーバー起動を確認してください。',
  STORAGE_FAILED: '端末内ストレージの保存に失敗しました。',
};

let boundHandlers: UiHandlers | null = null;
let manualTapTrigger: (() => boolean) | null = null;

let currentScreen: ScreenName = 'home';
let currentItems: ContactItem[] = [];
let currentReceivedLinks: SafeLink[] = [];
let currentHistory: ReceivedRecord[] = [];
let bannerMessage: string | null = null;
let bannerTone: 'info' | 'success' | 'error' = 'info';
let sensorGranted = false;
let sentCompleted = false;

/**
 * `main.ts` から手動接触テスト関数を注入するためのフック（疎結合維持）。
 */
export function bindManualTapTrigger(trigger: () => boolean): void {
  manualTapTrigger = trigger;
}

function getRoot(): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  return document.getElementById('app');
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(
  label: string,
  onClick: () => void,
  variant: 'primary' | 'secondary' | 'danger' | 'ghost' = 'secondary',
): HTMLButtonElement {
  const btn = el('button', `btn btn-${variant}`, label);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function triggerHapticFeedback(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([60, 40, 80]);
    } catch {
      // ignore
    }
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function render(): void {
  const root = getRoot();
  if (!root) {
    return;
  }
  root.innerHTML = '';

  const shell = el('div', 'shell');
  const header = el('header', 'top-bar');
  header.append(
    el('div', 'brand', 'Bump Share β'),
    el('span', 'pill', currentScreen),
  );
  shell.appendChild(header);

  if (bannerMessage) {
    shell.appendChild(el('div', `banner banner-${bannerTone}`, bannerMessage));
  }

  const main = el('main', 'panel');
  shell.appendChild(main);
  root.appendChild(shell);

  const handlers = boundHandlers;
  if (!handlers) {
    main.appendChild(el('p', 'muted', '初期化中...'));
    return;
  }

  switch (currentScreen) {
    case 'home': {
      main.append(
        el('h1', 'title', 'スマホを当てて連絡先を交換'),
        el('p', 'muted', '2台同時に軽くコンッと当てるだけで、選んだSNS・連絡先をまとめて渡せます。'),
      );
      const actions = el('div', 'stack');
      actions.append(
        button('📱 交換をはじめる（送る / 受け取る）', () => handlers.onFindDevice(), 'primary'),
        button('✏️ 自分の連絡先を編集', () => handlers.onOpenEditor(), 'secondary'),
        button('🕘 受信履歴を見る', () => handlers.onOpenHistory(), 'secondary'),
      );
      main.appendChild(actions);
      break;
    }

    case 'roleSelect': {
      main.append(
        el('h2', 'subtitle', 'どちらにしますか？'),
        el('p', 'muted', '2台で片方が「送る」、もう片方が「受け取る」を選んでください。'),
      );
      const stack = el('div', 'stack');
      stack.append(
        button('📤 送る（送信側）', () => void handlers.onSelectRole('sender'), 'primary'),
        button('📥 受け取る（受信側）', () => void handlers.onSelectRole('receiver'), 'primary'),
        button('戻る', () => handlers.onCancel(), 'ghost'),
      );
      main.appendChild(stack);
      break;
    }

    case 'itemPicker': {
      main.append(
        el('h2', 'subtitle', '送る項目を選ぶ'),
        el('p', 'muted', '渡したい連絡先にチェックを入れてから待機画面へ進みます。'),
      );

      if (currentItems.length === 0) {
        main.append(
          el('p', 'muted', '連絡先が登録されていません。先に「自分の連絡先を編集」から追加してください。'),
          button('連絡先を編集する', () => handlers.onOpenEditor(), 'primary'),
          button('戻る', () => handlers.onCancel(), 'ghost'),
        );
        break;
      }

      const selectedIds = new Set(currentItems.map((item) => item.id));
      const list = el('div', 'check-list');

      for (const item of currentItems) {
        const row = el('label', 'check-item');
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            selectedIds.add(item.id);
          } else {
            selectedIds.delete(item.id);
          }
        });
        const meta = el('div', 'check-meta');
        meta.append(
          el('div', 'item-label', `${item.label}`),
          el('div', 'item-value', `[${item.type}] ${item.value}`),
        );
        row.append(checkbox, meta);
        list.appendChild(row);
      }

      const stack = el('div', 'stack');
      stack.append(
        button(
          'この内容で接触待機へ',
          () => void handlers.onSelectItems(Array.from(selectedIds)),
          'primary',
        ),
        button('キャンセル', () => handlers.onCancel(), 'ghost'),
      );
      main.append(list, stack);
      break;
    }

    case 'readyToSend':
    case 'waitingReceive': {
      const isSender = currentScreen === 'readyToSend';
      const pulse = el('div', sentCompleted ? 'radar radar-done' : 'radar', sentCompleted ? '✅' : isSender ? '📤' : '📥');
      main.append(
        pulse,
        el(
          'h2',
          'subtitle center',
          sentCompleted
            ? '送信が完了しました！'
            : isSender
              ? '送信待機中… 端末を当ててください'
              : '受信待機中… 端末を当ててください',
        ),
        el(
          'p',
          'muted center',
          sentCompleted
            ? '相手の画面に連絡先が表示されています。'
            : '両端末で待機画面を開いたまま軽く接触させると、同時振動マッチングで自動交換します。',
        ),
      );

      const stack = el('div', 'stack');
      if (!sentCompleted) {
        if (!sensorGranted) {
          stack.append(
            button(
              '📳 センサーを有効にする（iPhone は必須）',
              () => {
                void handlers.onRequestSensorPermission().then((ok) => {
                  sensorGranted = ok;
                  if (ok) {
                    bannerTone = 'success';
                    bannerMessage = '加速度センサーが有効になりました。端末を当ててください！';
                    render();
                  }
                });
              },
              'secondary',
            ),
          );
        }

        stack.append(
          button(
            '👆 手動で接触テスト（PC / HTTP 環境用）',
            () => {
              if (!manualTapTrigger) {
                return;
              }
              const fired = manualTapTrigger();
              if (fired) {
                bannerTone = 'info';
                bannerMessage = '接触イベントを送信しました。相手の接触と照合中...';
                render();
              }
            },
            'primary',
          ),
        );
      }

      stack.append(
        button(sentCompleted ? 'ホームに戻る' : 'キャンセル', () => handlers.onCancel(), sentCompleted ? 'primary' : 'danger'),
      );
      main.appendChild(stack);
      break;
    }

    case 'receivedLinks': {
      main.append(
        el('h2', 'subtitle', '🎉 連絡先を受け取りました'),
        el('p', 'muted', 'リンクをタップすると確認後に別タブで開きます（履歴にも自動保存済み）。'),
      );

      const list = el('div', 'link-list');
      for (const link of currentReceivedLinks) {
        const card = el('div', 'link-card');
        const info = el('div', 'check-meta');
        info.append(
          el('div', 'item-label', link.label),
          el('div', 'item-value', `${link.domain} · ${link.value}`),
        );
        card.append(info, button('開く', () => handlers.onOpenLink(link), 'primary'));
        list.appendChild(card);
      }

      const stack = el('div', 'stack');
      stack.append(button('ホームに戻る', () => handlers.onCancel(), 'secondary'));
      main.append(list, stack);
      break;
    }

    case 'editor': {
      main.append(
        el('h2', 'subtitle', '自分の連絡先を編集'),
        el('p', 'muted', '登録データは端末のブラウザ内（localStorage）にのみ保存されます。'),
      );

      const list = el('div', 'link-list');
      if (currentItems.length === 0) {
        list.appendChild(el('p', 'muted', 'まだ連絡先が登録されていません。'));
      } else {
        for (const item of currentItems) {
          const card = el('div', 'link-card');
          const info = el('div', 'check-meta');
          info.append(
            el('div', 'item-label', item.label),
            el('div', 'item-value', `[${item.type}] ${item.value}`),
          );
          card.append(info, button('削除', () => handlers.onDeleteItem(item.id), 'danger'));
          list.appendChild(card);
        }
      }

      const form = el('form', 'editor-form');
      form.addEventListener('submit', (e) => e.preventDefault());

      const typeSelect = el('select', 'input');
      for (const [val, text] of [
        ['sns', 'SNS'],
        ['url', 'Web URL'],
        ['phone', '電話番号'],
        ['email', 'メール'],
      ] as const) {
        const opt = el('option', undefined, text);
        opt.value = val;
        typeSelect.appendChild(opt);
      }

      const serviceSelect = el('select', 'input');
      for (const [val, text] of [
        ['x', 'X (Twitter)'],
        ['instagram', 'Instagram'],
        ['github', 'GitHub'],
        ['line', 'LINE'],
        ['tiktok', 'TikTok'],
        ['', 'その他 (URL直接入力)'],
      ] as const) {
        const opt = el('option', undefined, text);
        opt.value = val;
        serviceSelect.appendChild(opt);
      }

      const labelInput = el('input', 'input');
      labelInput.placeholder = '表示名（例: X / 携帯）';

      const valueInput = el('input', 'input');
      valueInput.placeholder = '@ID または https://... / 090-...';

      typeSelect.addEventListener('change', () => {
        serviceSelect.style.display = typeSelect.value === 'sns' ? 'block' : 'none';
      });

      const addBtn = button(
        '追加して保存',
        () => {
          const type = typeSelect.value as ContactItem['type'];
          const service = type === 'sns' && serviceSelect.value ? serviceSelect.value : undefined;
          const label = labelInput.value.trim() || (service ? service.toUpperCase() : type);
          const value = valueInput.value.trim();
          if (!value) {
            bannerTone = 'error';
            bannerMessage = 'ID・URL・連絡先を入力してください。';
            render();
            return;
          }
          handlers.onSaveItem({ type, service, label, value });
        },
        'primary',
      );

      form.append(
        el('div', 'form-heading', '新しく追加'),
        typeSelect,
        serviceSelect,
        labelInput,
        valueInput,
        addBtn,
      );

      const footer = el('div', 'stack');
      footer.append(button('ホームに戻る', () => handlers.onCancel(), 'ghost'));

      main.append(list, form, footer);
      break;
    }

    case 'history': {
      main.append(
        el('h2', 'subtitle', `受信履歴（${currentHistory.length} / 50 件）`),
        el('p', 'muted', '最大 50 件まで自動保持され、古いものから自動で入れ替わります。'),
      );

      if (currentHistory.length === 0) {
        main.appendChild(el('p', 'muted', 'まだ受信履歴はありません。'));
      } else {
        const list = el('div', 'link-list');
        for (const rec of currentHistory) {
          const group = el('div', 'history-card');
          group.appendChild(el('div', 'history-time', formatDate(rec.receivedAt)));
          for (const link of rec.links) {
            const row = el('div', 'history-link-row');
            row.append(
              el('span', 'item-label', `${link.label} (${link.domain})`),
              button('開く', () => handlers.onOpenLink(link), 'secondary'),
            );
            group.appendChild(row);
          }
          list.appendChild(group);
        }
        main.appendChild(list);
      }

      const footer = el('div', 'stack');
      footer.append(button('ホームに戻る', () => handlers.onCancel(), 'secondary'));
      main.appendChild(footer);
      break;
    }
  }
}

export function bindHandlers(handlers: UiHandlers): void {
  boundHandlers = handlers;
}

export function showHome(): void {
  currentScreen = 'home';
  sentCompleted = false;
  bannerMessage = null;
  render();
}

export function showRoleSelect(): void {
  currentScreen = 'roleSelect';
  sentCompleted = false;
  bannerMessage = null;
  render();
}

export function showReadyToSend(): void {
  currentScreen = 'readyToSend';
  sentCompleted = false;
  bannerTone = 'info';
  bannerMessage = 'サーバー待機登録が完了しました。相手と端末を当ててください。';
  render();
}

export function showWaitingReceive(): void {
  currentScreen = 'waitingReceive';
  sentCompleted = false;
  bannerTone = 'info';
  bannerMessage = 'サーバー待機登録が完了しました。相手と端末を当ててください。';
  render();
}

export function showEditor(items: ContactItem[], _templates: Template[]): void {
  currentScreen = 'editor';
  currentItems = items;
  bannerMessage = null;
  render();
}

export function showItemPicker(items: ContactItem[], _templates: Template[]): void {
  currentScreen = 'itemPicker';
  currentItems = items;
  bannerMessage = null;
  render();
}

export function playSendAnimation(): void {
  triggerHapticFeedback();
  sentCompleted = true;
  bannerTone = 'success';
  bannerMessage = '✨ マッチング成立！連絡先を送信しました。';
  render();
}

export function playReceiveAnimation(): void {
  triggerHapticFeedback();
  bannerTone = 'success';
  bannerMessage = '✨ マッチング成立！連絡先を受信しました。';
}

export function showReceivedLinks(links: SafeLink[]): void {
  currentScreen = 'receivedLinks';
  currentReceivedLinks = links;
  render();
}

export function confirmOpenLink(link: SafeLink): boolean {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm(`${link.label}\n(${link.value})\n\n外部リンクを開きますか？`);
  }
  return true;
}

export function showHistory(records: ReceivedRecord[]): void {
  currentScreen = 'history';
  currentHistory = records;
  bannerMessage = null;
  render();
}

export function showError(error: ErrorCode): void {
  bannerTone = 'error';
  bannerMessage = `${ERROR_MESSAGES[error]} (${error})`;
  render();
}

export const uiBeta: UiModule = {
  bindHandlers,
  showHome,
  showRoleSelect,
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

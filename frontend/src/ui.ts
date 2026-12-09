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
let currentTemplates: Template[] = [];
let currentReceivedLinks: SafeLink[] = [];
let currentHistory: ReceivedRecord[] = [];
let bannerMessage: string | null = null;
let bannerTone: 'info' | 'success' | 'error' = 'info';
let pendingEditorNotice: string | null = null;
let sensorGranted = false;
let sentCompleted = false;
let editingItemId: string | null = null;
let editingTemplateId: string | null = null;
let activePresetId: string | null = null;
let selectedPickerIds = new Set<string>();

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
  small = false,
): HTMLButtonElement {
  const btn = el('button', `btn btn-${variant}${small ? ' btn-sm' : ''}`, label);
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
        el('p', 'muted', '2台同時に軽くコンッと当てるだけで、選んだSNS・連絡先をお互いにまとめて交換できます。'),
      );
      const actions = el('div', 'stack');
      actions.append(
        button('🤝 お互いに交換する（1回のコツン）', () => void handlers.onSelectRole('exchange'), 'primary'),
        button('📤📥 片方向で送る / 受け取る', () => handlers.onFindDevice(), 'secondary'),
        button('✏️ 自分のURL・プリセットを編集', () => handlers.onOpenEditor(), 'secondary'),
        button('🕘 受信履歴を見る', () => handlers.onOpenHistory(), 'secondary'),
      );
      main.appendChild(actions);
      break;
    }

    case 'roleSelect': {
      main.append(
        el('h2', 'subtitle', '交換方法を選ぶ'),
        el('p', 'muted', '基本は「お互いに交換」で1回のコツンで双方向交換できます。一方的に渡したい場合は送る／受け取るを選んでください。'),
      );
      const stack = el('div', 'stack');
      stack.append(
        button('🤝 お互いに交換する（双方向・おすすめ）', () => void handlers.onSelectRole('exchange'), 'primary'),
        button('📤 送るだけ（片方向・送信側）', () => void handlers.onSelectRole('sender'), 'secondary'),
        button('📥 受け取るだけ（片方向・受信側）', () => void handlers.onSelectRole('receiver'), 'secondary'),
        button('戻る', () => handlers.onCancel(), 'ghost'),
      );
      main.appendChild(stack);
      break;
    }

    case 'itemPicker': {
      main.append(
        el('h2', 'subtitle', '送る URL・連絡先を選ぶ'),
        el('p', 'muted', '保存したプリセットからワンタップ選択するか、個別にチェックを入れて待機画面へ進みます。'),
      );

      if (currentItems.length === 0) {
        main.append(
          el('p', 'muted', 'URL・連絡先が登録されていません。先に「URL・プリセットを編集」から追加してください。'),
        );
        const emptyActions = el('div', 'stack');
        emptyActions.append(
          button('✏️ URL・プリセットを追加する', () => handlers.onOpenEditor(), 'primary'),
          button('戻る', () => handlers.onCancel(), 'ghost'),
        );
        main.appendChild(emptyActions);
        break;
      }

      const validItemIdSet = new Set(currentItems.map((item) => item.id));

      // 保存済みプリセット選択バー
      if (currentTemplates.length > 0) {
        main.appendChild(el('div', 'form-heading', '⭐ プリセットから選ぶ'));
        const presetBar = el('div', 'preset-bar');
        for (const tpl of currentTemplates) {
          const validIds = tpl.itemIds.filter((id) => validItemIdSet.has(id));
          if (validIds.length === 0) {
            continue;
          }
          const isActive = activePresetId === tpl.id;
          const chip = el(
            'button',
            `preset-chip${isActive ? ' preset-chip-active' : ''}`,
            `⭐ ${tpl.name} (${validIds.length})`,
          );
          chip.type = 'button';
          chip.addEventListener('click', () => {
            activePresetId = tpl.id;
            selectedPickerIds = new Set(validIds);
            bannerTone = 'info';
            bannerMessage = `プリセット「${tpl.name}」を選択しました（${validIds.length}件）`;
            render();
          });
          presetBar.appendChild(chip);
        }

        const allChip = el(
          'button',
          `preset-chip${activePresetId === null && selectedPickerIds.size === currentItems.length ? ' preset-chip-active' : ''}`,
          `すべて (${currentItems.length})`,
        );
        allChip.type = 'button';
        allChip.addEventListener('click', () => {
          activePresetId = null;
          selectedPickerIds = new Set(currentItems.map((item) => item.id));
          bannerMessage = null;
          render();
        });
        presetBar.appendChild(allChip);
        main.appendChild(presetBar);
      }

      const list = el('div', 'check-list');
      for (const item of currentItems) {
        const row = el('label', 'check-item');
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selectedPickerIds.has(item.id);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            selectedPickerIds.add(item.id);
          } else {
            selectedPickerIds.delete(item.id);
          }
          activePresetId = null;
          render();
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
          `この内容で接触待機へ（${selectedPickerIds.size}件）`,
          () => {
            if (selectedPickerIds.size === 0) {
              bannerTone = 'error';
              bannerMessage = '送信する URL・連絡先を 1 件以上選択してください。';
              render();
              return;
            }
            void handlers.onSelectItems(Array.from(selectedPickerIds));
          },
          'primary',
        ),
        button('✏️ URL・プリセットを追加・編集する', () => handlers.onOpenEditor(), 'secondary'),
        button('キャンセル', () => handlers.onCancel(), 'ghost'),
      );
      main.append(list, stack);
      break;
    }

    case 'readyToExchange':
    case 'readyToSend':
    case 'waitingReceive': {
      const isExchange = currentScreen === 'readyToExchange';
      const isSender = currentScreen === 'readyToSend';
      const icon = sentCompleted
        ? isExchange
          ? '⏳'
          : '✅'
        : isExchange
          ? '🤝'
          : isSender
            ? '📤'
            : '📥';
      const pulse = el('div', sentCompleted && !isExchange ? 'radar radar-done' : 'radar', icon);
      main.append(
        pulse,
        el(
          'h2',
          'subtitle center',
          sentCompleted
            ? isExchange
              ? '送信完了！相手の連絡先を受信中…'
              : '送信が完了しました！'
            : isExchange
              ? '相互交換待機中… 端末を当ててください'
              : isSender
                ? '送信待機中… 端末を当ててください'
                : '受信待機中… 端末を当ててください',
        ),
        el(
          'p',
          'muted center',
          sentCompleted
            ? isExchange
              ? 'まもなく相手の連絡先が表示されます。'
              : '相手の画面に連絡先が表示されています。'
            : isExchange
              ? '両端末で相互交換の待機画面を開いたまま軽く接触させると、1回のコツンでお互いの連絡先を交換します。'
              : '両端末で待機画面を開いたまま軽く接触させると、同時振動マッチングで自動交換します。',
        ),
      );

      const stack = el('div', 'stack');
      if (!sentCompleted) {
        if (!sensorGranted) {
          stack.append(
            button(
              '📳 センサーを有効にする（iPhone / iPad は必須）',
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
        el('h2', 'subtitle', '自分の URL・プリセットを編集'),
        el('p', 'muted', '任意の URL や連絡先、よく使う組み合わせ（プリセット）を端末のブラウザ内（localStorage）に保存できます。'),
      );

      const list = el('div', 'link-list');
      if (currentItems.length === 0) {
        list.appendChild(el('p', 'muted', 'まだ URL・連絡先が登録されていません。下のフォームから追加してください。'));
      } else {
        for (const item of currentItems) {
          const card = el('div', 'link-card');
          const info = el('div', 'check-meta');
          info.append(
            el('div', 'item-label', item.label),
            el('div', 'item-value', `[${item.type}] ${item.value}`),
          );
          const btnRow = el('div', 'btn-row');
          btnRow.append(
            button(
              '編集',
              () => {
                editingItemId = item.id;
                bannerMessage = null;
                render();
              },
              'secondary',
              true,
            ),
            button(
              '削除',
              () => {
                if (editingItemId === item.id) {
                  editingItemId = null;
                }
                pendingEditorNotice = `「${item.label}」を削除しました。`;
                handlers.onDeleteItem(item.id);
              },
              'danger',
              true,
            ),
          );
          card.append(info, btnRow);
          list.appendChild(card);
        }
      }

      const editingItem = editingItemId
        ? currentItems.find((i) => i.id === editingItemId) ?? null
        : null;

      const form = el('form', 'editor-form');
      form.addEventListener('submit', (e) => e.preventDefault());

      const typeSelect = el('select', 'input');
      for (const [val, text] of [
        ['url', '任意の URL（https://...）'],
        ['sns', 'SNS（@ID から自動生成）'],
        ['phone', '電話番号'],
        ['email', 'メール'],
      ] as const) {
        const opt = el('option', undefined, text);
        opt.value = val;
        typeSelect.appendChild(opt);
      }
      typeSelect.value = editingItem ? editingItem.type : 'url';

      const serviceSelect = el('select', 'input');
      for (const [val, text] of [
        ['x', 'X (Twitter)'],
        ['instagram', 'Instagram'],
        ['github', 'GitHub'],
        ['line', 'LINE'],
        ['tiktok', 'TikTok'],
        ['youtube', 'YouTube'],
        ['', 'その他 (URL直接入力)'],
      ] as const) {
        const opt = el('option', undefined, text);
        opt.value = val;
        serviceSelect.appendChild(opt);
      }
      if (editingItem?.type === 'sns') {
        serviceSelect.value = '';
      }

      const labelInput = el('input', 'input');
      labelInput.placeholder = '表示名（例: 自分のサイト / Instagram / ポートフォリオ）';
      labelInput.value = editingItem ? editingItem.label : '';

      const valueInput = el('input', 'input');
      const updatePlaceholders = () => {
        const currentType = typeSelect.value;
        serviceSelect.style.display = currentType === 'sns' ? 'block' : 'none';
        if (currentType === 'url') {
          valueInput.placeholder = 'https://example.com（https:// は省略可）';
        } else if (currentType === 'sns') {
          valueInput.placeholder = '@ユーザー名 または https://...';
        } else if (currentType === 'phone') {
          valueInput.placeholder = '090-1234-5678';
        } else {
          valueInput.placeholder = 'name@example.com';
        }
      };
      valueInput.value = editingItem ? editingItem.value : '';
      updatePlaceholders();
      typeSelect.addEventListener('change', updatePlaceholders);

      const saveItemBtn = button(
        editingItem ? '変更を保存' : 'URL・連絡先を追加して保存',
        () => {
          const type = typeSelect.value as ContactItem['type'];
          const service = type === 'sns' && serviceSelect.value ? serviceSelect.value : undefined;
          const value = valueInput.value.trim();
          const label =
            labelInput.value.trim() ||
            (service ? service.toUpperCase() : type === 'url' ? value.replace(/^https?:\/\//i, '').slice(0, 32) : type);
          if (!value) {
            bannerTone = 'error';
            bannerMessage = 'URL・ID・連絡先を入力してください。';
            render();
            return;
          }
          const targetId = editingItem?.id;
          editingItemId = null;
          pendingEditorNotice = targetId
            ? `「${label}」を更新しました。`
            : `「${label}」を保存しました。`;
          handlers.onSaveItem({
            ...(targetId ? { id: targetId } : {}),
            type,
            service,
            label,
            value,
          });
        },
        'primary',
      );

      form.append(
        el('div', 'form-heading', editingItem ? `「${editingItem.label}」を編集中` : '＋ 任意の URL・連絡先を追加'),
        typeSelect,
        serviceSelect,
        labelInput,
        valueInput,
        saveItemBtn,
      );
      if (editingItem) {
        form.append(
          button(
            '編集をキャンセル',
            () => {
              editingItemId = null;
              render();
            },
            'ghost',
          ),
        );
      }

      // --- 送信プリセット（URL セット）管理セクション ---
      const presetSection = el('div', 'section-divider');
      presetSection.append(
        el('h3', 'subtitle', '⭐ 送信プリセット（URL セット）'),
        el('p', 'muted', 'よく使う URL の組み合わせに名前を付けて保存すると、交換時にワンタップで選べます。'),
      );

      const itemLabelById = new Map(currentItems.map((i) => [i.id, i.label]));

      if (currentTemplates.length === 0) {
        presetSection.appendChild(el('p', 'muted', 'まだプリセットはありません。'));
      } else {
        const tplList = el('div', 'link-list');
        for (const tpl of currentTemplates) {
          const validLabels = tpl.itemIds
            .map((id) => itemLabelById.get(id))
            .filter((name): name is string => Boolean(name));
          const card = el('div', 'link-card');
          const info = el('div', 'check-meta');
          info.append(
            el('div', 'item-label', `⭐ ${tpl.name}（${validLabels.length}件）`),
            el(
              'div',
              'preset-meta',
              validLabels.length > 0 ? validLabels.join(' / ') : '含まれる項目が削除されています',
            ),
          );
          const btnRow = el('div', 'btn-row');
          btnRow.append(
            button(
              '編集',
              () => {
                editingTemplateId = tpl.id;
                bannerMessage = null;
                render();
              },
              'secondary',
              true,
            ),
            button(
              '削除',
              () => {
                if (editingTemplateId === tpl.id) {
                  editingTemplateId = null;
                }
                if (activePresetId === tpl.id) {
                  activePresetId = null;
                }
                pendingEditorNotice = `プリセット「${tpl.name}」を削除しました。`;
                handlers.onDeleteTemplate(tpl.id);
              },
              'danger',
              true,
            ),
          );
          card.append(info, btnRow);
          tplList.appendChild(card);
        }
        presetSection.appendChild(tplList);
      }

      if (currentItems.length > 0) {
        const editingTpl = editingTemplateId
          ? currentTemplates.find((t) => t.id === editingTemplateId) ?? null
          : null;

        const tplForm = el('form', 'editor-form');
        tplForm.addEventListener('submit', (e) => e.preventDefault());

        const tplNameInput = el('input', 'input');
        tplNameInput.placeholder = 'プリセット名（例: ハッカソン用 / 友達用 / SNS全部）';
        tplNameInput.value = editingTpl ? editingTpl.name : '';

        const tplSelectedIds = new Set<string>(
          editingTpl ? editingTpl.itemIds : currentItems.map((i) => i.id),
        );

        const miniList = el('div', 'mini-check-list');
        for (const item of currentItems) {
          const row = el('label', 'check-item');
          const cb = el('input');
          cb.type = 'checkbox';
          cb.checked = tplSelectedIds.has(item.id);
          cb.addEventListener('change', () => {
            if (cb.checked) {
              tplSelectedIds.add(item.id);
            } else {
              tplSelectedIds.delete(item.id);
            }
          });
          const meta = el('div', 'check-meta');
          meta.append(
            el('div', 'item-label', item.label),
            el('div', 'item-value', item.value),
          );
          row.append(cb, meta);
          miniList.appendChild(row);
        }

        const saveTplBtn = button(
          editingTpl ? 'プリセットを更新' : 'プリセットを保存',
          () => {
            const name = tplNameInput.value.trim();
            if (!name) {
              bannerTone = 'error';
              bannerMessage = 'プリセット名を入力してください。';
              render();
              return;
            }
            if (tplSelectedIds.size === 0) {
              bannerTone = 'error';
              bannerMessage = 'プリセットに含める URL・連絡先を 1 件以上選択してください。';
              render();
              return;
            }
            const tplId = editingTpl?.id ?? `preset-${Date.now()}`;
            editingTemplateId = null;
            activePresetId = tplId;
            pendingEditorNotice = `プリセット「${name}」を保存しました。`;
            handlers.onSaveTemplate({
              id: tplId,
              name,
              itemIds: Array.from(tplSelectedIds),
            });
          },
          'primary',
        );

        tplForm.append(
          el('div', 'form-heading', editingTpl ? `プリセット「${editingTpl.name}」を編集中` : '＋ 新しいプリセットを作成'),
          tplNameInput,
          miniList,
          saveTplBtn,
        );
        if (editingTpl) {
          tplForm.append(
            button(
              'プリセット編集をキャンセル',
              () => {
                editingTemplateId = null;
                render();
              },
              'ghost',
            ),
          );
        }
        presetSection.appendChild(tplForm);
      }

      const footer = el('div', 'stack');
      footer.append(button('ホームに戻る', () => handlers.onCancel(), 'ghost'));

      main.append(list, form, presetSection, footer);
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

export function showReadyToExchange(): void {
  currentScreen = 'readyToExchange';
  sentCompleted = false;
  bannerTone = 'info';
  bannerMessage = '相互交換の待機登録が完了しました。両端末を当ててください。';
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

export function showEditor(items: ContactItem[], templates: Template[]): void {
  currentScreen = 'editor';
  currentItems = items;
  currentTemplates = templates;
  if (pendingEditorNotice) {
    bannerTone = 'success';
    bannerMessage = pendingEditorNotice;
    pendingEditorNotice = null;
  } else {
    bannerMessage = null;
  }
  render();
}

export function showItemPicker(items: ContactItem[], templates: Template[]): void {
  currentScreen = 'itemPicker';
  currentItems = items;
  currentTemplates = templates;
  bannerMessage = null;

  const validItemIdSet = new Set(items.map((item) => item.id));
  const matchedActive = activePresetId
    ? templates.find((t) => t.id === activePresetId)
    : undefined;
  const fallbackPreset = templates.find((t) =>
    t.itemIds.some((id) => validItemIdSet.has(id)),
  );
  const chosenPreset =
    matchedActive && matchedActive.itemIds.some((id) => validItemIdSet.has(id))
      ? matchedActive
      : fallbackPreset;

  if (chosenPreset) {
    activePresetId = chosenPreset.id;
    selectedPickerIds = new Set(
      chosenPreset.itemIds.filter((id) => validItemIdSet.has(id)),
    );
  } else {
    activePresetId = null;
    selectedPickerIds = new Set(items.map((item) => item.id));
  }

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
  pendingEditorNotice = null;
  bannerTone = 'error';
  bannerMessage = `${ERROR_MESSAGES[error]} (${error})`;
  render();
}

export const uiBeta: UiModule = {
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

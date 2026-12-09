/**
 * @fileoverview 端末内保存モジュール（`localStorage`）の本実装。
 *
 * 【責務】
 * - 自分の連絡先項目（`ContactItem[]`）、受信履歴（`ReceivedRecord[]`）、
 *   テンプレート（`Template[]`）をブラウザの `localStorage` に保存・読込する
 * - 履歴削除機能を持たないため、`addHistory` は最大 50 件まで保持し、超過分は古い順に自動削除する
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 * - 失敗は throw せず必ず `{ ok: false, error: 'STORAGE_FAILED' }` で返す。
 */

import type { ContactItem, ReceivedRecord, Result, SafeLink, Template } from '../../shared/types';
import type { StoreModule } from './contracts';

const ITEMS_KEY = 'bump_share:items:v1';
const HISTORY_KEY = 'bump_share:history:v1';
const TEMPLATES_KEY = 'bump_share:templates:v1';
const MAX_HISTORY_RECORDS = 50;

const INITIAL_SAMPLE_ITEMS: ContactItem[] = [
  {
    id: 'default-x',
    type: 'sns',
    label: 'X (サンプル)',
    value: 'https://x.com/example',
  },
  {
    id: 'default-web',
    type: 'url',
    label: 'ポートフォリオ (サンプル)',
    value: 'https://example.com',
  },
];

function readJson<T>(key: string, fallback: T): { ok: true; data: T } | { ok: false } {
  try {
    if (typeof localStorage === 'undefined') {
      return { ok: true, data: fallback };
    }
    const raw = localStorage.getItem(key);
    if (raw === null) {
      return { ok: true, data: fallback };
    }
    return { ok: true, data: JSON.parse(raw) as T };
  } catch {
    return { ok: false };
  }
}

function writeJson<T>(key: string, value: T): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function ensureInitialItems(): ContactItem[] {
  try {
    if (typeof localStorage === 'undefined') {
      return INITIAL_SAMPLE_ITEMS.map((item) => ({ ...item }));
    }
    const raw = localStorage.getItem(ITEMS_KEY);
    if (raw === null) {
      writeJson(ITEMS_KEY, INITIAL_SAMPLE_ITEMS);
      return INITIAL_SAMPLE_ITEMS.map((item) => ({ ...item }));
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ContactItem[]) : [];
  } catch {
    return [];
  }
}

export function listItems(): ContactItem[] {
  return ensureInitialItems().map((item) => ({ ...item }));
}

export function listTemplates(): Template[] {
  const res = readJson<Template[]>(TEMPLATES_KEY, []);
  if (!res.ok || !Array.isArray(res.data)) {
    return [];
  }
  return res.data.map((tpl) => ({ ...tpl, itemIds: [...tpl.itemIds] }));
}

export function resolveItems(itemIds: string[], templateIds?: string[]): ContactItem[] {
  const allItems = listItems();
  const byId = new Map(allItems.map((item) => [item.id, item]));
  const selectedIds = new Set<string>(itemIds);

  if (templateIds && templateIds.length > 0) {
    const templates = listTemplates();
    const tplIdSet = new Set(templateIds);
    for (const tpl of templates) {
      if (!tplIdSet.has(tpl.id)) {
        continue;
      }
      for (const id of tpl.itemIds) {
        selectedIds.add(id);
      }
    }
  }

  const resolved: ContactItem[] = [];
  for (const id of selectedIds) {
    const item = byId.get(id);
    if (item) {
      resolved.push({ ...item });
    }
  }
  return resolved;
}

export function saveItem(item: ContactItem): Result<ContactItem> {
  const items = listItems();
  const idx = items.findIndex((existing) => existing.id === item.id);
  const next = idx >= 0 ? items.map((e, i) => (i === idx ? { ...item } : e)) : [...items, { ...item }];

  if (!writeJson(ITEMS_KEY, next)) {
    return { ok: false, error: 'STORAGE_FAILED' };
  }
  return { ok: true, data: { ...item } };
}

export function deleteItem(itemId: string): Result {
  const items = listItems();
  const next = items.filter((item) => item.id !== itemId);
  if (!writeJson(ITEMS_KEY, next)) {
    return { ok: false, error: 'STORAGE_FAILED' };
  }

  // 削除した項目を参照していたプリセット（テンプレート）からも整合性のために除外する
  const templates = listTemplates();
  let changed = false;
  const cleanedTemplates = templates.map((tpl) => {
    const filtered = tpl.itemIds.filter((id) => id !== itemId);
    if (filtered.length !== tpl.itemIds.length) {
      changed = true;
    }
    return { ...tpl, itemIds: filtered };
  });
  if (changed) {
    writeJson(TEMPLATES_KEY, cleanedTemplates);
  }

  return { ok: true, data: undefined };
}

export function listHistory(): ReceivedRecord[] {
  const res = readJson<ReceivedRecord[]>(HISTORY_KEY, []);
  if (!res.ok || !Array.isArray(res.data)) {
    return [];
  }
  return res.data;
}

export function addHistory(links: SafeLink[]): Result<ReceivedRecord> {
  const current = listHistory();
  const record: ReceivedRecord = {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    receivedAt: new Date().toISOString(),
    links: links.map((link) => ({ ...link })),
  };

  // 最大 50 件まで保持し、超過分は古い順に自動削除する
  const next = [record, ...current].slice(0, MAX_HISTORY_RECORDS);
  if (!writeJson(HISTORY_KEY, next)) {
    return { ok: false, error: 'STORAGE_FAILED' };
  }
  return { ok: true, data: record };
}

export function saveTemplate(template: Template): Result<Template> {
  const templates = listTemplates();
  const idx = templates.findIndex((existing) => existing.id === template.id);
  const copy: Template = { ...template, itemIds: [...template.itemIds] };
  const next = idx >= 0 ? templates.map((t, i) => (i === idx ? copy : t)) : [...templates, copy];

  if (!writeJson(TEMPLATES_KEY, next)) {
    return { ok: false, error: 'STORAGE_FAILED' };
  }
  return { ok: true, data: copy };
}

export function deleteTemplate(templateId: string): Result {
  const templates = listTemplates();
  const next = templates.filter((t) => t.id !== templateId);
  if (!writeJson(TEMPLATES_KEY, next)) {
    return { ok: false, error: 'STORAGE_FAILED' };
  }
  return { ok: true, data: undefined };
}

export const storeReal: Partial<StoreModule> = {
  listItems,
  resolveItems,
  saveItem,
  deleteItem,
  addHistory,
  listHistory,
  listTemplates,
  saveTemplate,
  deleteTemplate,
};

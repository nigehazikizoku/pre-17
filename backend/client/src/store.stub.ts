/**
 * @fileoverview 端末内保存モジュールのハリボテ（スタブ）。
 *
 * 【責務】
 * - 本実装（`store.ts`）が完成するまでの間、見本の連絡先2件や成功 `Result` を返す
 *
 * 【疎結合ルール】
 * - 他モジュール（`link` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { ContactItem, ReceivedRecord, Result, SafeLink, Template } from '../../shared/types';
import type { StoreModule } from './contracts';

const SAMPLE_ITEMS: ContactItem[] = [
  {
    id: 'sample-1',
    type: 'sns',
    label: 'X (見本)',
    value: 'https://x.com/sample_user',
  },
  {
    id: 'sample-2',
    type: 'url',
    label: 'Webサイト (見本)',
    value: 'https://example.com/profile',
  },
];

export function listItems(): ContactItem[] {
  console.log('[store.stub] listItems');
  return SAMPLE_ITEMS.map((item) => ({ ...item }));
}

export function resolveItems(itemIds: string[], templateIds?: string[]): ContactItem[] {
  console.log('[store.stub] resolveItems', { itemIds, templateIds });
  return SAMPLE_ITEMS.map((item) => ({ ...item }));
}

export function saveItem(item: ContactItem): Result<ContactItem> {
  console.log('[store.stub] saveItem', { item });
  return { ok: true, data: item };
}

export function deleteItem(itemId: string): Result {
  console.log('[store.stub] deleteItem', { itemId });
  return { ok: true, data: undefined };
}

export function addHistory(links: SafeLink[]): Result<ReceivedRecord> {
  console.log('[store.stub] addHistory', { linkCount: links.length });
  const record: ReceivedRecord = {
    id: `dummy-history-${Date.now()}`,
    receivedAt: new Date().toISOString(),
    links: links.map((link) => ({ ...link })),
  };
  return { ok: true, data: record };
}

export function listHistory(): ReceivedRecord[] {
  console.log('[store.stub] listHistory');
  return [];
}

export function listTemplates(): Template[] {
  console.log('[store.stub] listTemplates');
  return [];
}

export function saveTemplate(template: Template): Result<Template> {
  console.log('[store.stub] saveTemplate', { template });
  return { ok: true, data: template };
}

export function deleteTemplate(templateId: string): Result {
  console.log('[store.stub] deleteTemplate', { templateId });
  return { ok: true, data: undefined };
}

export const storeStub: StoreModule = {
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

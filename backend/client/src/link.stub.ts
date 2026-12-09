/**
 * @fileoverview リンク検査・正規化モジュールのハリボテ（スタブ）。
 *
 * 【責務】
 * - 本実装（`link.ts`）が完成するまでの間、固定の成功結果・ダミーデータを返す
 *
 * 【疎結合ルール】
 * - 他モジュール（`store` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 */

import type { ContactItem, Result, SafeLink } from '../../shared/types';
import type { LinkModule } from './contracts';

const DUMMY_SAFE_LINKS: SafeLink[] = [
  {
    type: 'sns',
    label: 'X (Dummy)',
    value: 'https://x.com/example_user',
    domain: 'x.com',
  },
  {
    type: 'url',
    label: 'Portfolio (Dummy)',
    value: 'https://example.com',
    domain: 'example.com',
  },
];

export function validateLink(value: string): Result<string> {
  console.log('[link.stub] validateLink', { value });
  return { ok: true, data: 'example.com' };
}

export function sanitizePayload(raw: unknown): Result<SafeLink[]> {
  console.log('[link.stub] sanitizePayload', { hasRaw: raw !== undefined });
  return {
    ok: true,
    data: DUMMY_SAFE_LINKS.map((link) => ({ ...link })),
  };
}

export function normalizeInput(
  type: ContactItem['type'],
  service: string | undefined,
  input: string,
): string {
  console.log('[link.stub] normalizeInput', { type, service, input });
  return input;
}

export const linkStub: LinkModule = {
  validateLink,
  sanitizePayload,
  normalizeInput,
};

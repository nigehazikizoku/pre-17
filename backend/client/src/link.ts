/**
 * @fileoverview リンク検査・正規化モジュールの本実装。
 *
 * 【責務】
 * - `validateLink`: `https:` / `tel:` / `mailto:` スキームのみを許可し、ドメインを抽出する
 * - `sanitizePayload`: 受信データ（`unknown`）を厳格に検査し、`SafeLink[]` を生成する
 * - `normalizeInput`: SNS アカウント名・電話番号・メールアドレス・URL の入力補助正規化
 *
 * 【疎結合ルール】
 * - 他モジュール（`store` / `sensor` / `net` / `app` / `ui`）を一切 import しない。
 * - 失敗は throw せず必ず `Result` 型で返す。
 */

import type { ContactItem, Result, SafeLink } from '../../shared/types';
import type { LinkModule } from './contracts';

const ALLOWED_SCHEMES = new Set(['https:', 'tel:', 'mailto:']);
const ALLOWED_ITEM_TYPES = new Set<ContactItem['type']>(['sns', 'phone', 'email', 'url']);
const MAX_URL_LENGTH = 2048;
const MAX_LABEL_LENGTH = 64;
const MAX_ITEMS = 20;
const MAX_PAYLOAD_BYTES = 8 * 1024;


const SNS_BASE_URLS: Record<string, string> = {
  x: 'https://x.com/',
  twitter: 'https://x.com/',
  instagram: 'https://instagram.com/',
  github: 'https://github.com/',
  tiktok: 'https://www.tiktok.com/@',
  youtube: 'https://www.youtube.com/@',
  linkedin: 'https://www.linkedin.com/in/',
  line: 'https://line.me/ti/p/',
};

function getJsonByteLength(value: unknown): number | null {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') {
      return null;
    }
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(serialized).length;
    }
    return serialized.length;
  } catch {
    return null;
  }
}

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function normalizeInput(
  type: ContactItem['type'],
  service: string | undefined,
  input: string,
): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return '';
  }

  if (type === 'phone') {
    if (trimmed.toLowerCase().startsWith('tel:')) {
      return `tel:${trimmed.slice(4).replace(/[\s\-()]/g, '')}`;
    }
    return `tel:${trimmed.replace(/[\s\-()]/g, '')}`;
  }

  if (type === 'email') {
    if (trimmed.toLowerCase().startsWith('mailto:')) {
      return `mailto:${trimmed.slice(7).trim()}`;
    }
    return `mailto:${trimmed}`;
  }

  // 明示的なスキームがある場合はそのまま validateLink へ渡す（http: や javascript: を誤って救済しない）
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }

  if (type === 'sns' && service) {
    const base = SNS_BASE_URLS[service.toLowerCase()];
    if (base) {
      const handle = trimmed.replace(/^@+/, '');
      return `${base}${encodeURIComponent(handle)}`;
    }
  }

  if (type === 'url') {
    return `https://${trimmed}`;
  }

  return trimmed;
}

export function validateLink(value: string): Result<string> {
  if (typeof value !== 'string') {
    return { ok: false, error: 'INVALID_LINK' };
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || hasControlChars(trimmed)) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'INVALID_LINK' };
  }

  const scheme = parsed.protocol.toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  if (scheme === 'https:') {
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { ok: false, error: 'INVALID_LINK' };
    }
    return { ok: true, data: parsed.hostname.toLowerCase() };
  }

  if (scheme === 'tel:') {
    const numberPart = trimmed.slice(4);
    if (!/^\+?[0-9]{5,20}$/.test(numberPart)) {
      return { ok: false, error: 'INVALID_LINK' };
    }
    return { ok: true, data: 'tel' };
  }

  // mailto:
  const addressPart = trimmed.slice(7).split('?')[0] ?? '';
  const atIndex = addressPart.indexOf('@');
  if (atIndex <= 0 || atIndex === addressPart.length - 1) {
    return { ok: false, error: 'INVALID_LINK' };
  }
  const mailDomain = addressPart.slice(atIndex + 1).toLowerCase();
  if (!mailDomain.includes('.')) {
    return { ok: false, error: 'INVALID_LINK' };
  }
  return { ok: true, data: mailDomain };
}

export function sanitizePayload(raw: unknown): Result<SafeLink[]> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'INVALID_LINK' };
  }

  const byteSize = getJsonByteLength(raw);
  if (byteSize === null || byteSize > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  const candidate = raw as Record<string, unknown>;
  if (candidate.version !== 1 || !Array.isArray(candidate.items)) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  if (candidate.items.length === 0 || candidate.items.length > MAX_ITEMS) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  const safeLinks: SafeLink[] = [];
  const seen = new Set<string>();

  for (const rawItem of candidate.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      return { ok: false, error: 'INVALID_LINK' };
    }
    const item = rawItem as Record<string, unknown>;
    if (
      typeof item.type !== 'string' ||
      !ALLOWED_ITEM_TYPES.has(item.type as ContactItem['type']) ||
      typeof item.label !== 'string' ||
      typeof item.value !== 'string'
    ) {
      return { ok: false, error: 'INVALID_LINK' };
    }

    const label = item.label.trim();
    const value = item.value.trim();
    if (!label || label.length > MAX_LABEL_LENGTH || hasControlChars(label)) {
      return { ok: false, error: 'INVALID_LINK' };
    }

    const validated = validateLink(value);
    if (!validated.ok) {
      return { ok: false, error: 'INVALID_LINK' };
    }

    const dedupeKey = `${item.type}:${value}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    safeLinks.push({
      type: item.type as ContactItem['type'],
      label,
      value,
      domain: validated.data,
    });
  }

  if (safeLinks.length === 0) {
    return { ok: false, error: 'INVALID_LINK' };
  }

  return { ok: true, data: safeLinks };
}

export const linkReal: Partial<LinkModule> = {
  validateLink,
  sanitizePayload,
  normalizeInput,
};

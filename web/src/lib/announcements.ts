/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { AnnouncementItem } from '@/features/dashboard/types'

export const SITE_NOTICE_KEY = 'site-notice'

export function announcementCategory(item: AnnouncementItem): string {
  return typeof item.category === 'string' ? item.category.trim() : ''
}

export function announcementCategories(items: AnnouncementItem[]): string[] {
  return [...new Set(items.map(announcementCategory).filter(Boolean))]
}

export function compareAnnouncements(
  a: AnnouncementItem,
  b: AnnouncementItem
): number {
  const pinned = Number(b.pinned === true) - Number(a.pinned === true)
  return (
    pinned ||
    (Date.parse(b.publishDate ?? '') || 0) -
      (Date.parse(a.publishDate ?? '') || 0)
  )
}

// Resolve older lists with multiple pins before filtering by category.
export function normalizeAnnouncementPins<T extends AnnouncementItem>(
  items: T[],
  notice: string
): T[] {
  const pinned = notice.trim()
    ? undefined
    : items.filter((item) => item.pinned === true).sort(compareAnnouncements)[0]
  return items.map((item) =>
    item.pinned === true && item !== pinned ? { ...item, pinned: false } : item
  )
}

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

/**
 * Generate a unique key for an announcement
 * Prefer backend id, fall back to a content hash so edits register
 */
export function getAnnouncementKey(item: AnnouncementItem): string {
  if (item.id !== undefined && item.id !== null) {
    return `id:${item.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate: item.publishDate || '',
    content: (item.content || '').trim(),
    extra: (item.extra || '').trim(),
    type: item.type || '',
    title: (item.title || '').trim(),
    link:
      'link' in item && typeof item.link === 'string' ? item.link.trim() : '',
  })
  return `hash:${hashString(fingerprint)}`
}

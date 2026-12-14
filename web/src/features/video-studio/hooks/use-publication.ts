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
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { PublishedAnimation } from '../types'

export type CollectionScope = 'gallery' | 'mine' | 'review'

export function withPublicationTitle(
  item: PublishedAnimation,
  untitled: string
) {
  return item.title?.trim()
    ? item
    : { ...item, title: `${untitled} #${item.id}` }
}

export function publicationParams(scope: CollectionScope) {
  if (scope === 'review') return { review: true, status: 'all' }
  return { mine: scope === 'mine', review: false }
}

export function usePublication(
  userId: number,
  id: number,
  scope: CollectionScope
) {
  const { t } = useTranslation()
  return useQuery<PublishedAnimation>({
    select: (item) => withPublicationTitle(item, t('Untitled')),
    queryKey: ['animation-gallery', userId, scope, 'publication', id],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/api/animation-gallery/${id}`, {
        params: publicationParams(scope),
        signal,
        disableDuplicate: true,
      })
      return requireServerSuccess(response.data).data as PublishedAnimation
    },
    retry: false,
    meta: { errorToast: scope !== 'mine' },
    gcTime: 0,
    refetchInterval: (query) =>
      scope === 'mine' &&
      query.state.data?.review_status === 'pending' &&
      !query.state.data.unpublished_at
        ? 30000
        : false,
  })
}

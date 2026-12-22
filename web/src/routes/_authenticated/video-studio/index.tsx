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
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { VideoStudio } from '@/features/video-studio'
import { MyAnimations } from '@/features/video-studio/components/animation-gallery'
import { useIsAdmin } from '@/hooks/use-admin'
import { isSidebarModuleEnabled } from '@/lib/nav-modules'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/video-studio/')({
  validateSearch: z.object({
    status: z
      .enum(['all', 'pending', 'approved', 'hidden', 'rejected'])
      .optional()
      .catch(undefined),
    review: z.boolean().optional().catch(undefined),
    works: z.boolean().optional().catch(undefined),
    page: z.number().int().positive().optional().catch(undefined),
    work: z.number().int().positive().optional().catch(undefined),
    gallery: z.boolean().optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.gallery) {
      throw redirect({ to: '/animation-gallery', replace: true })
    }
    if (!isSidebarModuleEnabled('chat', 'video_studio')) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: VideoStudioRoute,
})

function VideoStudioRoute() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const isAdmin = useIsAdmin()
  const { works, review, status, page, work } = Route.useSearch()
  const navigate = Route.useNavigate()
  if (!userId) return null
  return (
    <>
      <VideoStudio
        key={userId}
        userId={userId}
        autoGuide={!works && !review}
        onShowWorks={() => void navigate({ search: { works: true } })}
        onReview={
          isAdmin
            ? () => void navigate({ search: { review: true, status: 'all' } })
            : undefined
        }
      />
      {(works || (review && isAdmin)) && (
        <MyAnimations
          userId={userId}
          page={page}
          work={work}
          review={isAdmin && review}
          status={status}
        />
      )}
    </>
  )
}

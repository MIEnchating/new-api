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

import { PublicLayout } from '@/components/layout'
import { resolveProtectedRouteAuthentication } from '@/features/auth/lib/protected-route-auth'
import { AnimationGallery } from '@/features/video-studio/components/animation-gallery'
import { bootstrapAuthentication } from '@/lib/auth-session'
import { isSidebarModuleEnabled } from '@/lib/nav-modules'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/animation-gallery/')({
  validateSearch: z.object({
    mine: z.boolean().optional().catch(undefined),
    page: z.number().int().positive().optional().catch(undefined),
    work: z.number().int().positive().optional().catch(undefined),
  }),
  beforeLoad: async ({ location, search }) => {
    const authenticated = await resolveProtectedRouteAuthentication({
      getAuth: () => useAuthStore.getState().auth,
      bootstrap: bootstrapAuthentication,
    })
    if (!authenticated) {
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }
    if (search.mine) {
      throw redirect({
        to: '/video-studio',
        search: { works: true, page: search.page, work: search.work },
        replace: true,
      })
    }
    if (!isSidebarModuleEnabled('chat', 'video_studio')) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: AnimationGalleryRoute,
})

function AnimationGalleryRoute() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const { page, work } = Route.useSearch()
  if (!userId) return null
  return (
    <PublicLayout
      showMainContainer={false}
      headerProps={{ fullWidth: true, className: 'bg-background border-b' }}
    >
      <AnimationGallery key={userId} userId={userId} page={page} work={work} />
    </PublicLayout>
  )
}

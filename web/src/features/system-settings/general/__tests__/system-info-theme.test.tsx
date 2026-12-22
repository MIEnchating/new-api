/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, test } from 'vitest'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { SystemInfoSection } from '../system-info-section'

function renderSystemInfo() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  function Fixture() {
    const [actionsContainer, setActionsContainer] =
      useState<HTMLDivElement | null>(null)

    return (
      <QueryClientProvider client={client}>
        <div ref={setActionsContainer} />
        <SettingsPageProvider actionsContainer={actionsContainer}>
          <SystemInfoSection
            defaultValues={{
              SystemName: 'New API',
              ServerAddress: '',
              general_setting: {
                docs_link: '',
                color_preset: 'default',
                partnership_link: '',
                media_workspace_link: '',
              },
              TrustedSiteOrigins: '',
              TaskPublicAddress: '',
              Logo: '',
              Footer: '',
              About: '',
              HomePageContent: '',
              legal: { user_agreement: '', privacy_policy: '' },
            }}
          />
        </SettingsPageProvider>
      </QueryClientProvider>
    )
  }

  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  return render(<RouterProvider router={router} />)
}

test('renders the default theme with the shared select and its color preview', async () => {
  renderSystemInfo()

  const trigger = await screen.findByRole('combobox', {
    name: 'Default site theme',
  })

  expect(trigger).toHaveTextContent('preset.default')
  expect(trigger).not.toBeInstanceOf(HTMLSelectElement)

  fireEvent.click(trigger)

  const defaultOption = await screen.findByRole('option', {
    name: 'preset.default',
  })
  expect(defaultOption.querySelector('[aria-hidden="true"]')).toHaveStyle({
    background:
      'linear-gradient(135deg, oklch(0.68 0.2 25) 0%, oklch(0.8 0.17 85) 25%, oklch(0.72 0.18 155) 50%, oklch(0.66 0.19 245) 75%, oklch(0.68 0.2 315) 100%)',
  })
})

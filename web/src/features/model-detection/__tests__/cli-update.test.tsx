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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { ModelDetectionCLIUpdate } from '../cli-update'

afterEach(() => useAuthStore.getState().auth.reset())

function renderUpdater(role = 100, options = {}) {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'operator', role })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/verify/methods') {
      return {
        data: {
          success: true,
          data: {
            scope: 'model_detection.cli.update',
            methods: [{ method: 'password', available: true }],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          current_version: '0.0.1',
          latest_version: '0.0.2',
          update_available: true,
          can_update: true,
          ...options,
        },
      },
    }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <ModelDetectionCLIUpdate />
    </QueryClientProvider>
  )
  return { ...view, client }
}

it.each([1, 10])(
  'hides executable updates from role %s without fetching versions',
  (role) => {
    renderUpdater(role)
    expect(
      screen.queryByRole('button', { name: 'CLI updates' })
    ).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalled()
  }
)

it.each([
  {
    can_update: false,
    message: 'Online updates require Node.js and npm on the server.',
  },
  { update_available: false, message: 'Already up to date.' },
])('disables updates when $message', async ({ message, ...options }) => {
  const user = userEvent.setup()
  renderUpdater(100, options)
  await user.click(screen.getByRole('button', { name: 'CLI updates' }))
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Update CLI' })).toBeDisabled()
})

it('requires confirmation and version-bound verification before updating and refreshing samples', async () => {
  const user = userEvent.setup()
  const { client } = renderUpdater()
  client.setQueryData(['model-detection-challenges', 7], {
    token: 'old-samples',
  })
  let finishUpdate!: (value: unknown) => void
  const reply = new Promise((resolve) => {
    finishUpdate = resolve
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/verify') {
      return {
        data: {
          success: true,
          data: {
            proof_token: 'update-proof',
            expires_at: Math.floor(Date.now() / 1000) + 60,
            method: 'password',
            scope: 'model_detection.cli.update',
          },
        },
      }
    }
    return reply
  })
  await user.click(screen.getByRole('button', { name: 'CLI updates' }))
  expect(await screen.findByText('0.0.1')).toBeVisible()
  expect(screen.getByText('0.0.2')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Update CLI' }))
  const confirm = await screen.findByRole('alertdialog')
  expect(
    within(confirm).getByText(/Install lmfpd 0.0.2 from npm/)
  ).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  await user.click(within(confirm).getByRole('button', { name: 'Update CLI' }))
  await user.type(
    await screen.findByLabelText('Password', { selector: 'input' }),
    'test-password'
  )
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/model-detection/cli',
      { version: '0.0.2' },
      expect.objectContaining({
        headers: { 'X-Security-Proof': 'update-proof' },
      })
    )
  )
  expect(post).toHaveBeenCalledWith(
    '/api/verify',
    expect.objectContaining({
      scope: 'model_detection.cli.update',
      context: { version: '0.0.2' },
    }),
    expect.anything()
  )
  expect(screen.getByRole('button', { name: 'Updating…' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Check for updates' })
  ).toBeDisabled()
  await act(async () => {
    finishUpdate({ data: { success: true, data: { version: '0.0.2' } } })
    await reply
  })
  expect(await screen.findByText('Already up to date.')).toBeVisible()
  expect(
    client.getQueryState(['model-detection-challenges', 7])?.isInvalidated
  ).toBe(true)
})

it('allows retrying a failed version check without enabling installation', async () => {
  const user = userEvent.setup()
  renderUpdater()
  vi.mocked(api.get).mockResolvedValueOnce({
    data: { success: false, message: 'Registry unavailable' },
  })
  await user.click(screen.getByRole('button', { name: 'CLI updates' }))
  expect(await screen.findByText('Registry unavailable')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Update CLI' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Check for updates' }))
  expect(await screen.findByText('0.0.2')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Update CLI' })).toBeEnabled()
})

it('cancels verification without submitting an update', async () => {
  const user = userEvent.setup()
  renderUpdater()
  const post = vi.spyOn(api, 'post')
  await user.click(screen.getByRole('button', { name: 'CLI updates' }))
  await screen.findByText('0.0.2')
  await user.click(screen.getByRole('button', { name: 'Update CLI' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Update CLI',
    })
  )
  await screen.findByLabelText('Password', { selector: 'input' })
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(post).not.toHaveBeenCalled()
  expect(await screen.findByRole('alertdialog')).toBeVisible()
})

it('preserves the displayed version and permits retry after an installation failure', async () => {
  const user = userEvent.setup()
  renderUpdater()
  const errorToast = vi.spyOn(toast, 'error')
  vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/verify') {
      return {
        data: {
          success: true,
          data: {
            proof_token: 'update-proof',
            expires_at: Math.floor(Date.now() / 1000) + 60,
            method: 'password',
            scope: 'model_detection.cli.update',
          },
        },
      }
    }
    return {
      data: {
        success: false,
        message: 'Update failed',
      },
    }
  })
  await user.click(screen.getByRole('button', { name: 'CLI updates' }))
  await screen.findByText('0.0.2')
  await user.click(screen.getByRole('button', { name: 'Update CLI' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Update CLI',
    })
  )
  await user.type(
    await screen.findByLabelText('Password', { selector: 'input' }),
    'test-password'
  )
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  await waitFor(() => expect(errorToast).toHaveBeenCalledWith('Update failed'))
  expect(screen.getByText('0.0.1')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Update CLI' })).toBeEnabled()
})

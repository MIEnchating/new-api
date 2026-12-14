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
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { InternalAxiosRequestConfig } from 'axios'
import { afterEach, expect, it } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { Teams } from '..'
import type { TeamDetails } from '../api'

const originalAdapter = api.defaults.adapter
const alpha = {
  id: 8,
  name: 'Alpha',
  quota: 100,
  subaccounts: [
    {
      user_id: 2,
      username: 'bob',
      disabled: false,
      status: 1,
      used_quota: 5,
      initial_password_expires_at: 0,
    },
  ],
} satisfies TeamDetails
afterEach(() => {
  api.defaults.adapter = originalAdapter
  useAuthStore.getState().auth.reset()
})

function renderTeams(
  respond: (request: InternalAxiosRequestConfig) => unknown
) {
  useAuthStore.setState(({ auth }) => ({
    auth: {
      ...auth,
      user: { id: 1, username: 'alice', role: 1 },
      accessToken: 'test',
      accessExpiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  api.defaults.adapter = async (config) => {
    const result = respond(config)
    const data =
      typeof result === 'string'
        ? { success: false, message: result }
        : { success: true, data: result }
    return { config, status: 200, statusText: 'OK', headers: {}, data }
  }
  render(
    <QueryClientProvider client={client}>
      <Teams />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

it('validates team names before creating a team from the empty state', async () => {
  let created = false
  const user = renderTeams((req) => {
    if (req.method === 'post') {
      expect(JSON.parse(req.data)).toEqual({ name: 'Alpha' })
      created = true
      return alpha
    }
    if (req.url === '/api/teams') return created ? [alpha] : []
    return alpha
  })
  await screen.findByText('No teams yet')
  await user.click(screen.getByRole('button', { name: 'Create team' }))
  const name = screen.getByRole('textbox', { name: 'Team name' })
  await user.type(name, `${'x'.repeat(65)}{Enter}`)
  await screen.findByText('Team names must contain 1 to 64 characters.')
  expect(name).toHaveAttribute('aria-invalid', 'true')
  await user.clear(name)
  await user.type(name, ' Alpha {Enter}')
  await screen.findByText('Alpha')
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Disband team' })
  ).toBeEnabled()
})

it('keeps the first account form visible with guidance when the team is empty', async () => {
  const name = 'A'.repeat(64)
  renderTeams((req) =>
    req.url === '/api/teams' ? [alpha] : { ...alpha, name, subaccounts: null }
  )
  expect(await screen.findByRole('heading', { name })).toHaveClass('break-all')
  expect(screen.getByText('No subaccounts yet')).toBeVisible()
  expect(
    screen.getByText('Enter a username to generate an initial password.')
  ).toBeVisible()
  const form = screen.getByRole('form', { name: 'Create subaccount' })
  expect(form).toHaveClass(
    'flex-col',
    '@md/accounts:flex-row',
    '@2xl/accounts:w-auto'
  )
  expect(within(form).getByRole('textbox', { name: 'Username' })).toBeEnabled()
  expect(
    within(form).getByRole('button', { name: 'Create subaccount' })
  ).toBeEnabled()
})

it('opens the team menu with the keyboard and requires confirmation to disband', async () => {
  const user = renderTeams((req) =>
    req.url === '/api/teams' ? [alpha] : alpha
  )
  const menu = await screen.findByRole('button', { name: 'More actions' })
  expect(menu).toHaveAttribute('aria-expanded', 'false')
  menu.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeEnabled()
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  await user.click(screen.getByRole('menuitem', { name: 'Disband team' }))
  await screen.findByText(
    'Disband Alpha? All its subaccounts will permanently lose access.'
  )
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('heading', { name: 'Alpha' })).toBeVisible()
})

it('updates the team heading and account list after switching teams', async () => {
  const beta = { ...alpha, id: 9, name: 'Beta', subaccounts: null }
  const user = renderTeams((req) => {
    if (req.url === '/api/teams') return [alpha, beta]
    return req.url === '/api/teams/8' ? alpha : beta
  })
  await screen.findByRole('listitem', { name: 'bob' })
  await user.click(screen.getByRole('combobox', { name: 'Switch team' }))
  await user.click(await screen.findByRole('option', { name: 'Beta' }))
  expect(await screen.findByRole('heading', { name: 'Beta' })).toBeVisible()
  expect(screen.getByText('No subaccounts yet')).toBeVisible()
  expect(screen.queryByRole('listitem', { name: 'bob' })).toBeNull()
})

it('shows activation controls only for pending accounts that can sign in', async () => {
  const pending = { ...alpha.subaccounts[0], initial_password_expires_at: 100 }
  const blocked = { ...pending, username: 'carol', user_id: 3, status: 2 }
  renderTeams((req) =>
    req.url === '/api/teams'
      ? [alpha]
      : {
          ...alpha,
          subaccounts: [pending, blocked],
        }
  )
  const list = within(await screen.findByRole('list', { name: 'Subaccounts' }))
  const bob = within(list.getByRole('listitem', { name: 'bob' }))
  expect(bob.getByText('Pending activation')).toBeVisible()
  expect(
    bob.getByRole('button', { name: 'Regenerate initial password' })
  ).toBeEnabled()
  const carol = within(list.getByRole('listitem', { name: 'carol' }))
  expect(carol.getByText('Disabled')).toBeVisible()
  expect(carol.queryByRole('button')).toBeNull()
})

it('binds verification to the new account and shows its password only once', async () => {
  const secret = 'example-initial-password'
  const user = renderTeams((req) => {
    if (req.url === '/api/teams') return [alpha]
    if (req.url === '/api/verify/methods') {
      return {
        scope: 'team.manage',
        methods: [{ method: '2fa', available: true }],
        oauth_providers: [],
        password_encryption_enabled: false,
      }
    }
    if (req.url === '/api/verify') {
      expect(JSON.parse(req.data)).toMatchObject({
        scope: 'team.manage',
        context: { team_id: 8, action: 'create', username: 'child' },
      })
      return {
        scope: 'team.manage',
        method: '2fa',
        proof_token: 'test-proof',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      }
    }
    if (req.url === '/api/teams/8/subaccounts') {
      expect(req.headers.get('X-Security-Proof')).toBe('test-proof')
      expect(JSON.parse(req.data)).toEqual({
        action: 'create',
        username: 'child',
      })
      return { username: 'child', password: secret }
    }
    return alpha
  })
  const input = await screen.findByRole('textbox', { name: 'Username' })
  await user.type(input, 'a@b{Enter}')
  await screen.findByText(
    'Use 1–20 letters, numbers, dots, underscores or hyphens.'
  )
  await user.clear(input)
  await user.type(input, 'child{Enter}')
  await user.type(
    await screen.findByLabelText('Authenticator code or backup code'),
    '123456'
  )
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  await screen.findByText(secret)
  await user.click(screen.getByRole('button', { name: 'Copy password' }))
  expect(await navigator.clipboard.readText()).toBe(secret)
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByText(secret)).toBeNull())
})

it('disables the selected account only after confirmation', async () => {
  let disabled = false
  const user = renderTeams((req) => {
    if (req.url === '/api/teams') return [alpha]
    if (req.method === 'post') {
      expect(req.url).toBe('/api/teams/8/subaccounts')
      expect(JSON.parse(req.data)).toEqual({ action: 'disable', user_id: 2 })
      disabled = true
      return {}
    }
    return {
      ...alpha,
      subaccounts: alpha.subaccounts?.map((account) => ({
        ...account,
        disabled,
      })),
    }
  })
  const bob = within(await screen.findByRole('listitem', { name: 'bob' }))
  await user.click(bob.getByRole('button', { name: 'Disable' }))
  expect(disabled).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await bob.findByRole('button', { name: 'Enable' })).toBeVisible()
})

it('shows a retry after a failed list request and recovers', async () => {
  let ready = false
  const user = renderTeams(() => (ready ? [] : 'Operation failed'))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  ready = true
  await user.click(retry)
  expect(await screen.findByText('No teams yet')).toBeVisible()
})

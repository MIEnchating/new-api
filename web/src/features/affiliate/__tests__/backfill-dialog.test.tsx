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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AxiosAdapter } from 'axios'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { Toaster } from 'sonner'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import { api } from '@/lib/api'

import { AffiliateBackfillDialog } from '../backfill-dialog'

const i18n = createInstance()
const originalAdapter = api.defaults.adapter
const result = {
  inviter_id: 11,
  inviter_username: 'referrer',
  invitee_id: 22,
  invitee_username: 'new-user',
  bind_relation: true,
  registration_quota: 200,
  first_topup_quota: 300,
  wallet_usage_quota: 100,
  invitee_quota: 50,
  reward_count: 4,
  unverified_logs: 1,
}

beforeAll(async () => {
  await i18n.use(initReactI18next).init({ lng: 'en', resources: { en } })
})
afterEach(() => {
  api.defaults.adapter = originalAdapter
})

function renderDialog(adapter: AxiosAdapter, disabled = false) {
  api.defaults.adapter = adapter
  const onSuccess = vi.fn()
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AffiliateBackfillDialog onSuccess={onSuccess} disabled={disabled} />
        <Toaster />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return onSuccess
}

async function fillForm(invitee = '22') {
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('button', { name: 'Backfill referral rewards' })
  )
  await user.type(screen.getByRole('spinbutton', { name: 'Inviter ID' }), '11')
  await user.type(
    screen.getByRole('spinbutton', { name: 'Invited user ID' }),
    invitee
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Reason' }),
    '  Missing code  '
  )
  return user
}

test('previews identified users and unpaid rewards before confirming a backfill', async () => {
  const calls: Array<{ path: string; input: unknown }> = []
  const onSuccess = renderDialog(async (config) => {
    calls.push({ path: config.url ?? '', input: JSON.parse(config.data) })
    return {
      data: { success: true, data: result },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  })
  const user = await fillForm()
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  const confirmation = await screen.findByRole('alertdialog')
  expect(within(confirmation).getByText('referrer (ID: 11)')).toBeVisible()
  expect(within(confirmation).getByText('new-user (ID: 22)')).toBeVisible()
  expect(
    within(confirmation).getByText('Wallet usage commission')
  ).toBeVisible()
  expect(within(confirmation).getByRole('status')).toHaveTextContent(
    'could not be verified'
  )
  expect(calls).toEqual([
    {
      path: '/api/user/aff/backfill/preview',
      input: { inviter_id: 11, invitee_id: 22, reason: 'Missing code' },
    },
  ])
  await user.click(
    within(confirmation).getByRole('button', { name: 'Confirm' })
  )
  await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
  expect(calls[1]).toEqual({
    path: '/api/user/aff/backfill',
    input: { inviter_id: 11, invitee_id: 22, reason: 'Missing code' },
  })
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

test('rejects self invitations without requesting a preview', async () => {
  const adapter = vi.fn<AxiosAdapter>()
  renderDialog(adapter)
  const user = await fillForm('11')
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'different positive user IDs'
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Invited user ID' })
  ).toHaveAttribute('aria-invalid', 'true')
  expect(adapter).not.toHaveBeenCalled()
})

test('retains the confirmation after a business error and allows retrying', async () => {
  let reject = true
  const onSuccess = renderDialog(async (config) => ({
    data:
      config.url?.endsWith('/preview') || !reject
        ? { success: true, data: result }
        : {
            success: false,
            message: 'The invited user already has a different inviter',
          },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  }))
  const user = await fillForm()
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  const confirmation = await screen.findByRole('alertdialog')
  await user.click(
    within(confirmation).getByRole('button', { name: 'Confirm' })
  )
  expect(
    await screen.findByText('The invited user already has a different inviter')
  ).toBeVisible()
  expect(onSuccess).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(
      within(confirmation).getByRole('button', { name: 'Confirm' })
    ).toBeEnabled()
  )
  reject = false
  await user.click(
    within(confirmation).getByRole('button', { name: 'Confirm' })
  )
  await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
})

test('disables the entry when compliance has not been confirmed', () => {
  renderDialog(vi.fn<AxiosAdapter>(), true)
  expect(
    screen.getByRole('button', { name: 'Backfill referral rewards' })
  ).toBeDisabled()
})

test('keeps the form locked while a preview is pending and restores it after failure', async () => {
  let finishPreview: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    finishPreview = resolve
  })
  renderDialog(async (config) => {
    await pending
    return {
      data: { success: false, message: 'Referral users must be enabled' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  })
  const user = await fillForm()
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  expect(screen.getByRole('button', { name: 'Processing...' })).toBeDisabled()
  expect(screen.getByRole('spinbutton', { name: 'Inviter ID' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('dialog')).toBeVisible()
  finishPreview?.()
  expect(
    await screen.findByText('Referral users must be enabled')
  ).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled()
  )
  expect(screen.getByRole('spinbutton', { name: 'Inviter ID' })).toHaveValue(11)
})

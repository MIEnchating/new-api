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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, onTestFinished, vi } from 'vitest'

import { api } from '@/lib/api'

import type { User } from '../../types'
import { UsersMutateDrawer } from '../users-mutate-drawer'
import { UsersProvider } from '../users-provider'

const target: User = {
  id: 2,
  username: 'managed-user',
  display_name: 'Managed user',
  role: 1,
  status: 1,
  quota: 0,
  used_quota: 0,
  request_count: 0,
  group: 'premium',
}

async function openGroupPicker(getGroups: () => string[]) {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/group_names') {
      return { data: { success: true, data: getGroups() } }
    }
    if (url === '/api/group/') {
      return {
        data: { success: true, data: ['premium', 'default', 'channel-only'] },
      }
    }
    if (url === '/api/authz/catalog') {
      return { data: { success: true, data: { resources: [], roles: [] } } }
    }
    return { data: { success: true, data: target } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  onTestFinished(() => client.clear())
  render(
    <QueryClientProvider client={client}>
      <UsersProvider>
        <UsersMutateDrawer
          open
          onOpenChange={() => undefined}
          currentRow={target}
        />
      </UsersProvider>
    </QueryClientProvider>
  )
  const picker = await screen.findByRole('combobox', { name: 'User Group' })
  await waitFor(() => expect(picker).toHaveValue('premium'))
  await user.click(picker)
  return { user, picker }
}

it('offers only assigned groups and refreshes them after the last user leaves a group', async () => {
  let groups = ['premium', 'default']
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    groups = ['default']
    return { data: { success: true } }
  })
  const { user, picker } = await openGroupPicker(() => groups)
  const option = await screen.findByRole('option', { name: 'default' })
  expect(screen.getByRole('option', { name: 'premium' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(
    screen.queryByRole('option', { name: 'channel-only' })
  ).not.toBeInTheDocument()
  await user.click(option)
  expect(picker).toHaveValue('default')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/user/',
      expect.objectContaining({ id: 2, group: 'default' }),
      {}
    )
  )
  await user.click(picker)
  await screen.findByRole('option', { name: 'default' })
  await waitFor(() =>
    expect(
      screen.queryByRole('option', { name: 'premium' })
    ).not.toBeInTheDocument()
  )
})

it('keeps the current group without offering global groups when the user group list is empty', async () => {
  const { user, picker } = await openGroupPicker(() => [])
  expect(await screen.findByText('No results found')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(picker).toHaveValue('premium')
})

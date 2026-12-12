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
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { AnnouncementsSection } from '../announcements-section'

test('editing a legacy announcement saves its category, pin, title and Markdown while preserving the original date', async ({
  onTestFinished,
}) => {
  const user = userEvent.setup()
  const client = new QueryClient()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  onTestFinished(() => {
    put.mockRestore()
    client.clear()
  })
  const original = {
    id: 1,
    content: '**Maintenance**',
    publishDate: '2026-12-11T10:00:00Z',
    type: 'warning',
    extra: 'Note',
  }
  render(
    <QueryClientProvider client={client}>
      <AnnouncementsSection enabled data={JSON.stringify([original])} />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const dialog = within(await screen.findByRole('dialog'))
  await user.type(dialog.getByLabelText('Announcement title'), 'Schedule')
  const category = dialog.getByRole('combobox', { name: 'Category' })
  expect(category).toHaveValue('')
  await user.type(category, '  Maintenance windows  {Enter}')
  await user.click(dialog.getByRole('switch', { name: 'Show automatically' }))
  await user.click(dialog.getByRole('switch', { name: 'Pin announcement' }))
  await user.click(dialog.getByRole('tab', { name: 'Preview' }))
  expect(dialog.getByText('Maintenance', { selector: 'strong' })).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Update' }))
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/option/',
      expect.objectContaining({ key: 'console_setting.announcements' })
    )
  )
  const payload = put.mock.calls[0][1] as { value: string }
  expect(JSON.parse(payload.value)).toEqual([
    {
      ...original,
      title: 'Schedule',
      category: 'Maintenance windows',
      pinned: true,
      autoPopup: true,
    },
  ])
})

test('a new announcement defaults to no category or popup and cannot be added with only whitespace', async ({
  onTestFinished,
}) => {
  const client = new QueryClient()
  onTestFinished(() => client.clear())
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <AnnouncementsSection enabled data='[]' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Add Announcement' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByRole('combobox', { name: 'Category' })).toHaveValue('')
  expect(
    dialog.getByRole('switch', { name: 'Show automatically' })
  ).not.toBeChecked()
  expect(
    dialog.getByRole('switch', { name: 'Pin announcement' })
  ).not.toBeChecked()
  const body = dialog.getByRole('textbox', { name: 'Announcement content' })
  await user.type(body, '   ')
  await user.click(dialog.getByRole('button', { name: 'Add' }))
  expect(await dialog.findByText('Content is required')).toBeVisible()
  await user.clear(body)
  await user.type(body, '**New announcement**')
  await user.click(dialog.getByRole('button', { name: 'Add' }))
  expect(
    await screen.findByRole('row', { name: /New announcement/ })
  ).not.toHaveTextContent('System Notice')
})

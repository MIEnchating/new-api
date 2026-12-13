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
import { expect, onTestFinished, test, vi } from 'vitest'

import type { AnnouncementItem } from '@/features/dashboard/types'
import { api } from '@/lib/api'

import { AnnouncementsSection } from '../announcements-section'

const announcement = {
  id: 1,
  content: 'Maintenance',
  publishDate: '2026-06-12T08:00:00Z',
  category: ' Service ',
  pinned: true,
}

function renderSettings(items: AnnouncementItem[], notice = '') {
  const user = userEvent.setup()
  const client = new QueryClient()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  onTestFinished(() => {
    put.mockRestore()
    client.clear()
  })
  render(
    <QueryClientProvider client={client}>
      <AnnouncementsSection
        enabled
        data={JSON.stringify(items)}
        notice={notice}
      />
    </QueryClientProvider>
  )
  return { user, put }
}

test('editing a legacy announcement saves its category, pin, title and Markdown while preserving the original date', async () => {
  const original: AnnouncementItem = {
    id: 1,
    content: '**Maintenance**',
    publishDate: '2026-12-11T10:00:00Z',
    type: 'warning',
    extra: 'Note',
  }
  const { user, put } = renderSettings([original])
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

test('a new announcement defaults to no category or popup and cannot be added with only whitespace', async () => {
  const { user } = renderSettings([])
  expect(screen.getByRole('button', { name: 'Delete category' })).toBeDisabled()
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

test('deleting a category clears all matching labels only after confirmation and keeps the announcements', async () => {
  const update = {
    ...announcement,
    id: 2,
    content: 'Update',
    category: 'Service',
    pinned: false,
  }
  const other = { ...update, id: 3, content: 'Release', category: 'News' }
  const { user, put } = renderSettings([announcement, update, other])
  const remove = screen.getByRole('button', { name: 'Delete category' })
  await user.click(remove)
  const dialog = within(await screen.findByRole('alertdialog'))
  const confirm = dialog.getByRole('button', { name: 'Delete' })
  expect(confirm).toBeDisabled()
  await user.click(dialog.getByRole('combobox', { name: 'Category' }))
  await user.click(await screen.findByRole('option', { name: 'Service' }))
  await user.click(confirm)
  expect(
    screen.getByRole('row', { name: /Maintenance/ })
  ).not.toHaveTextContent('Service')
  expect(screen.getByRole('row', { name: /Update/ })).not.toHaveTextContent(
    'Service'
  )
  expect(put).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(JSON.parse((put.mock.calls[0][1] as { value: string }).value)).toEqual(
    [{ ...announcement, category: '' }, { ...update, category: '' }, other]
  )
})

test('cancelling category deletion leaves the only category and saved settings unchanged', async () => {
  const { user } = renderSettings([announcement])
  await user.click(screen.getByRole('button', { name: 'Delete category' }))
  const dialog = within(await screen.findByRole('alertdialog'))
  await user.click(dialog.getByRole('combobox', { name: 'Category' }))
  await user.keyboard('{ArrowDown}{Enter}')
  expect(dialog.getByRole('button', { name: 'Delete' })).toBeEnabled()
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('row', { name: /Maintenance/ })).toHaveTextContent(
    'Service'
  )
  expect(screen.getByRole('button', { name: 'Save Settings' })).toBeDisabled()
})

test('a system notice disables the ordinary pin even when editing a previously pinned announcement', async () => {
  const { user, put } = renderSettings([announcement], 'System maintenance')
  expect(screen.queryByLabelText('Pinned announcement')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const pin = screen.getByRole('switch', { name: 'Pin announcement' })
  expect(pin).not.toBeChecked()
  expect(pin).toHaveAttribute('aria-disabled', 'true')
  expect(pin).toHaveAccessibleDescription(/system notice/i)
  await user.click(screen.getByRole('button', { name: 'Update' }))
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(
    JSON.parse((put.mock.calls[0][1] as { value: string }).value)
  ).toMatchObject([{ id: 1, pinned: false }])
})

test('one ordinary pin blocks new pins until it is removed, ignoring a blank system notice', async () => {
  const { user } = renderSettings([announcement], '   ')
  await user.click(screen.getByRole('button', { name: 'Add Announcement' }))
  expect(
    screen.getByRole('switch', { name: 'Pin announcement' })
  ).toHaveAttribute('aria-disabled', 'true')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const pin = screen.getByRole('switch', { name: 'Pin announcement' })
  expect(pin).toBeChecked()
  await user.click(pin)
  await user.click(screen.getByRole('button', { name: 'Update' }))
  await user.click(screen.getByRole('button', { name: 'Add Announcement' }))
  expect(
    screen.getByRole('switch', { name: 'Pin announcement' })
  ).not.toHaveAttribute('aria-disabled', 'true')
})

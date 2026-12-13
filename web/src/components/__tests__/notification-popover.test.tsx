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
import { act, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { expect, onTestFinished, test, vi } from 'vitest'

import type { AnnouncementItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useNotificationStore } from '@/stores/notification-store'

import {
  NotificationDialog,
  NotificationPopover,
} from '../notification-popover'

function renderNotifications(announcements: AnnouncementItem[], notice = '') {
  render(
    <NotificationDialog
      open
      muted={false}
      initialKey={undefined}
      onRead={vi.fn()}
      onOpenChange={vi.fn()}
      onMarkAllRead={vi.fn()}
      onCloseForToday={vi.fn()}
      unreadKeys={new Set()}
      notice={notice}
      announcements={announcements}
      loading={false}
    />
  )
}

test('a quoted announcement renders as compact Markdown with a plain text preview', async () => {
  renderNotifications([
    {
      content: '> **Tip**\n>\n> `model_id`\n>\n> - Retry\n> - Switch models',
      type: 'warning',
      extra: '[Read more](/docs)',
    },
  ])

  const dialog = within(await screen.findByRole('dialog'))
  const preview = dialog.getByRole('button', { name: /Tip/ })
  expect(preview).not.toHaveTextContent('Warning')
  expect(preview).toHaveTextContent('model_id')
  expect(preview).not.toHaveTextContent(/[>*`[]|\/docs/)
  expect(within(preview).queryByRole('link')).toBeNull()

  const article = within(dialog.getByRole('article'))
  expect(article.queryByRole('heading', { level: 1 })).toBeNull()
  expect(article.getByRole('blockquote')).toHaveTextContent('Tip')
  expect(article.getByText('Tip', { selector: 'strong' })).toBeVisible()
  expect(article.getByRole('code')).toHaveTextContent('model_id')
  expect(article.getAllByRole('listitem')).toHaveLength(2)
  expect(article.getByRole('link', { name: 'Read more' })).toHaveAttribute(
    'href',
    '/docs'
  )
  expect(article.getByRole('blockquote').parentElement).toHaveClass('text-sm')
})

test('status colors the category in the list and detail without adding a status label', async () => {
  const user = userEvent.setup()
  renderNotifications([
    { content: 'Published', category: 'News', pinned: true, type: 'success' },
    { content: 'Upcoming', category: 'News', type: 'ongoing' },
  ])
  const pinned = screen.getByRole('button', { name: /Published/ })
  const regular = screen.getByRole('button', { name: /Upcoming/ })
  expect(pinned).toHaveTextContent('Pinned announcement')
  expect(pinned).not.toHaveTextContent('Success')
  expect(regular).not.toHaveTextContent('In progress')
  expect(within(pinned).getByText('News')).toHaveClass('bg-success/10')
  expect(within(regular).getByText('News')).toHaveClass('bg-info/10')
  await user.click(pinned)
  const article = within(screen.getByRole('article'))
  expect(article.getByText('News')).toHaveClass('bg-success/10')
  expect(article.queryByText('Success')).toBeNull()
})

test('selecting another entry switches the independently scrolling detail and indicates the current entry', async () => {
  const user = userEvent.setup()
  renderNotifications([
    { content: 'First' },
    { content: `## Second\n\n${'a'.repeat(400)}` },
  ])
  const panel = await screen.findByRole('tabpanel')
  expect(panel).toHaveClass('flex-col', 'md:flex-row')
  const first = screen.getByRole('button', { name: /First/ })
  expect(first).toHaveAttribute('aria-current', 'true')
  const second = screen.getByRole('button', { name: /Second/ })
  await user.click(second)
  expect(second).toHaveAttribute('aria-current', 'true')
  expect(first).not.toHaveAttribute('aria-current', 'true')
  const article = screen.getByRole('article')
  expect(article).toHaveClass('overflow-y-auto', 'min-w-0')
  expect(within(article).getByRole('heading', { name: 'Second' })).toBeVisible()
  expect(article).toHaveTextContent('a'.repeat(400))
})

test('with an empty list the system notice is still reachable by keyboard', async () => {
  const user = userEvent.setup()
  renderNotifications([], '**Maintenance**')
  expect(
    await screen.findByText('Maintenance', { selector: 'strong' })
  ).toBeVisible()
  const all = screen.getByRole('tab', { name: /All/ })
  await user.click(all)
  await user.keyboard('{ArrowRight}{Enter}')
  expect(screen.getByRole('tab', { name: 'System Notice' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(
    await screen.findByText('Maintenance', { selector: 'strong' })
  ).toBeVisible()
})

function mountNotifications(announcements: AnnouncementItem[], notice = '') {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, {
    announcements_enabled: true,
    announcements,
  })
  client.setQueryData(['notice'], { success: true, data: notice })
  onTestFinished(() => {
    client.clear()
    useNotificationStore.setState(useNotificationStore.getInitialState())
    useNotificationStore.persist.clearStorage()
  })
  const view = render(
    <QueryClientProvider client={client}>
      <NotificationPopover />
    </QueryClientProvider>
  )
  return { client, ...view }
}

test('only opted-in announcements pop up, and each click reads just that entry once', async () => {
  const user = userEvent.setup()
  const items = [
    { id: 1, content: 'Support', pinned: true },
    { id: 2, content: 'Update', publishDate: '2026-12-11', autoPopup: false },
    {
      id: 3,
      content: 'Maintenance',
      publishDate: '2026-12-10',
      autoPopup: true,
    },
  ]
  const view = mountNotifications(items)
  expect(await screen.findByRole('article')).toHaveTextContent('Maintenance')
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent('3 Unread')
  const entry = screen.getByRole('button', { name: /Maintenance/ })
  await user.click(entry)
  await user.click(entry)
  expect(entry).toHaveTextContent('Read')
  expect(dialog).toHaveTextContent('2 Unread')
  await user.click(screen.getByRole('button', { name: /Support/ }))
  expect(dialog).toHaveTextContent('1 Unread')
  expect(screen.getByRole('button', { name: /Update/ })).toHaveTextContent(
    'Unread'
  )
  view.unmount()
  mountNotifications(items)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Notifications' })
  ).toHaveTextContent('1')
})

test('the unread system notice takes priority and a changed notice can reopen after dismissal', async () => {
  const user = userEvent.setup()
  const items = [{ id: 1, content: 'Release', autoPopup: true }]
  const view = mountNotifications(items, 'Site alert')
  expect(await screen.findByRole('article')).toHaveTextContent('Site alert')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  view.unmount()
  const { client } = mountNotifications(items, 'Site alert')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Notifications' })
  ).toHaveTextContent('2')
  client.setQueryData(['notice'], { success: true, data: 'New alert' })
  expect(await screen.findByRole('article')).toHaveTextContent('New alert')
  await user.click(screen.getByRole('button', { name: /New alert/ }))
  expect(screen.getByRole('dialog')).toHaveTextContent('1 Unread')
  expect(screen.getByRole('button', { name: /Release/ })).toHaveTextContent(
    'Unread'
  )
})

test('marking announcements as read immediately clears the unread badge without refreshing', async () => {
  const user = userEvent.setup()
  mountNotifications(
    Array.from({ length: 21 }, (_, index) => ({
      id: index + 1,
      content: `Welcome ${index + 1}`,
    }))
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('21 Unread')
  expect(
    within(dialog).getByRole('button', { name: /Welcome 21/ })
  ).toBeVisible()
  await user.click(
    within(dialog).getByRole('button', { name: 'Mark all as read' })
  )
  expect(dialog).toHaveTextContent('0 Unread')
  expect(
    within(dialog).getByRole('button', { name: 'Mark all as read' })
  ).toBeDisabled()
})

test('when all announcements are read, the first entry opens above the month groups', async () => {
  const user = userEvent.setup()
  renderNotifications([
    {
      id: 1,
      title: 'Support',
      pinned: true,
      content: 'Always here',
      publishDate: '2024-06-10T12:00:00Z',
    },
    { id: 2, content: 'Older', publishDate: '2025-12-10T12:00:00Z' },
    {
      id: 3,
      title: 'New rates',
      category: 'pricing',
      content: '**Discount**',
      publishDate: '2026-12-11T12:00:00Z',
    },
    {
      id: 4,
      category: 'model',
      content: 'Model launch',
      publishDate: '2026-12-10T12:00:00Z',
    },
  ])
  const panel = within(await screen.findByRole('tabpanel'))
  const list = panel.getAllByRole('button')
  expect(list.map((b) => b.textContent)).toEqual([
    expect.stringContaining('Support'),
    expect.stringContaining('New rates'),
    expect.stringContaining('Model launch'),
    expect.stringContaining('Older'),
  ])
  expect(
    panel
      .getAllByRole('heading', { name: /December/ })
      .map((el) => el.textContent)
  ).toEqual(['December 2026', 'December 2025'])
  expect(list[0]).toHaveAttribute('aria-current', 'true')
  expect(panel.getByRole('article')).toHaveTextContent('Always here')
  await user.click(list[1])
  expect(panel.getByRole('heading', { name: 'New rates' })).toBeVisible()
  expect(panel.getByText('Discount', { selector: 'strong' })).toBeVisible()
})

test('opening the bell with all announcements unread selects the pinned first entry', async () => {
  const user = userEvent.setup()
  mountNotifications([
    { id: 1, content: 'Update' },
    { id: 2, content: 'Support', pinned: true },
  ])
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(await screen.findByRole('article')).toHaveTextContent('Support')
  expect(screen.getByRole('dialog')).toHaveTextContent('2 Unread')
})

test('opening the bell skips read notices and keeps the selected unread entry in view after it is read', async () => {
  const user = userEvent.setup()
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  onTestFinished(() => scroll.mockRestore())
  useNotificationStore.setState({
    lastReadNotice: 'Guide',
    readAnnouncementKeys: ['id:1'],
  })
  mountNotifications(
    [
      { id: 1, content: 'Latest', publishDate: '2026-11-11' },
      { id: 2, content: 'Older', publishDate: '2026-06-13' },
      { id: 3, content: 'Update', publishDate: '2026-09-01' },
    ],
    'Guide'
  )
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(await screen.findByRole('article')).toHaveTextContent('Update')
  const selected = screen.getByRole('button', { name: /Update/ })
  expect(selected).toHaveAttribute('aria-current', 'true')
  expect(scroll.mock.contexts).toContain(selected)
  await user.click(selected)
  expect(selected).toHaveTextContent('Read')
  expect(screen.getByRole('article')).toHaveTextContent('Update')
  await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(await screen.findByRole('article')).toHaveTextContent('Guide')
})

test('only existing categories have tabs and uncategorized items stay in All', async () => {
  const user = userEvent.setup()
  renderNotifications(
    [
      { content: 'Legacy' },
      { content: 'Network', category: ' Service status ' },
      { content: 'Downtime', category: 'Service status' },
      { content: 'Event', category: 'Events' },
    ],
    'Site notice'
  )
  expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
    'All',
    'System Notice',
    'Service status',
    'Events',
  ])
  await user.click(screen.getByRole('tab', { name: 'Service status' }))
  expect(await screen.findByRole('article')).toHaveTextContent('Network')
  expect(screen.getByRole('button', { name: /Downtime/ })).toBeVisible()
  expect(screen.queryByRole('button', { name: /Legacy/ })).toBeNull()
  await user.click(screen.getByRole('tab', { name: 'System Notice' }))
  expect(await screen.findByRole('article')).toHaveTextContent('Site notice')
})

test('without announcements only All and the empty state are shown', () => {
  renderNotifications([])
  expect(screen.getAllByRole('tab')).toHaveLength(1)
  expect(screen.getByText('No announcements at this time')).toBeVisible()
})

test('muting hides the bell count for today but leaves the announcement unread when manually opened', async () => {
  const user = userEvent.setup()
  mountNotifications([], 'Maintenance')
  expect(await screen.findByRole('article')).toHaveTextContent('Maintenance')
  await user.click(screen.getByRole('button', { name: 'Mute for today' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const bell = screen.getByRole('button', { name: 'Notifications' })
  expect(bell).not.toHaveTextContent('1')
  await user.click(bell)
  expect(await screen.findByRole('dialog')).toHaveTextContent('1 Unread')
})

test('month headings and article dates follow language switches and safely fall back on invalid locales', async () => {
  const added: string[] = []
  onTestFinished(async () => {
    await act(() => i18next.changeLanguage('en'))
    for (const code of added) i18next.removeResourceBundle(code, 'translation')
  })
  const publishDate = '2026-12-11T12:00:00'
  renderNotifications([{ content: 'Legacy', publishDate }])
  for (const [code, expectedLocale] of [
    ['zhCN', 'zh-CN'],
    ['zhTW', 'zh-TW'],
    ['en', 'en'],
    ['fr', 'fr'],
    ['ru', 'ru'],
    ['vi', 'vi'],
    ['ja', 'ja'],
    ['invalid_locale', undefined],
  ] as const) {
    if (!i18next.hasResourceBundle(code, 'translation')) {
      i18next.addResourceBundle(code, 'translation', {
        Announcements: 'Announcements',
      })
      added.push(code)
    }
    await act(() => i18next.changeLanguage(code))
    const locale = toIntlLocale(code)
    expect(locale).toBe(expectedLocale)
    const date = new Date(publishDate)
    expect(
      screen.getByRole('heading', {
        name: new Intl.DateTimeFormat(locale, {
          year: 'numeric',
          month: 'long',
        }).format(date),
      })
    ).toBeVisible()
    expect(screen.getByRole('article')).toHaveTextContent(
      new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
        .format(date)
        .replaceAll(/\s+/g, ' ')
    )
  }
})

test('a system notice is the only pin, including when filtering to a regular category', async () => {
  const user = userEvent.setup()
  renderNotifications(
    [{ content: 'Release', pinned: true, category: 'News' }],
    'Maintenance'
  )
  expect(screen.getByRole('button', { name: /Maintenance/ })).toHaveTextContent(
    'Pinned announcement'
  )
  expect(screen.getByRole('button', { name: /Release/ })).not.toHaveTextContent(
    'Pinned announcement'
  )
  await user.click(screen.getByRole('tab', { name: 'News' }))
  expect(
    await screen.findByRole('button', { name: /Release/ })
  ).not.toHaveTextContent('Pinned announcement')
})

test('only the newest legacy pin stays pinned across categories', async () => {
  const user = userEvent.setup()
  renderNotifications([
    {
      content: 'First',
      pinned: true,
      category: 'News',
      publishDate: '2026-01-01',
    },
    {
      content: 'Second',
      pinned: true,
      category: 'Events',
      publishDate: '2026-01-02',
    },
  ])
  expect(screen.getByRole('button', { name: /Second/ })).toHaveTextContent(
    'Pinned announcement'
  )
  await user.click(screen.getByRole('tab', { name: 'News' }))
  expect(
    await screen.findByRole('button', { name: /First/ })
  ).not.toHaveTextContent('Pinned announcement')
})

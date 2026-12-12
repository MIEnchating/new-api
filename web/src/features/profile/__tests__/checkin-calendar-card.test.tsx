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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import { getCheckinStatus, performCheckin } from '../api'
import { CheckinCalendarCard } from '../components/checkin-calendar-card'

vi.mock('../api', () => ({
  getCheckinStatus: vi.fn(),
  performCheckin: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  },
}))

const queryClients: QueryClient[] = []

function renderCheckinCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClients.push(queryClient)
  render(
    <QueryClientProvider client={queryClient}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
      />
    </QueryClientProvider>
  )
}

describe('check-in calendar card', () => {
  afterEach(() => {
    for (const client of queryClients) client.clear()
    queryClients.length = 0
    vi.clearAllMocks()
  })

  it.each([false, true])(
    'keeps the footer instructions visible when expanded (checked today: %s)',
    async (checkedToday) => {
      vi.mocked(getCheckinStatus).mockResolvedValue({
        success: true,
        data: {
          enabled: true,
          stats: {
            checked_in_today: checkedToday,
            total_checkins: 0,
            total_quota: 0,
            checkin_count: 0,
            records: [],
          },
        },
      })
      const user = userEvent.setup()
      renderCheckinCard()
      const toggle = await screen.findByRole('button', {
        name: /Daily Check-in/,
      })
      expect(toggle).toHaveAttribute('aria-expanded', String(!checkedToday))
      if (checkedToday) {
        expect(screen.getAllByText('Checked in')).toHaveLength(1)
        expect(
          screen.queryByRole('button', { name: 'Check in now' })
        ).toBeNull()
        await user.click(toggle)
      }

      expect(
        screen.getByText('You can only check in once per day')
      ).toBeVisible()
      for (const text of [
        'Check in daily to receive random quota rewards',
        'Rewards will be added directly to your balance',
        'Do not repeat check-in; only once per day',
      ]) {
        expect(screen.getByText(text, { selector: 'li' })).toBeVisible()
      }
    }
  )

  it('marks zero-reward dates and lets users navigate months with the keyboard', async () => {
    vi.setSystemTime(new Date(2026, 11, 12, 12))
    try {
      vi.mocked(getCheckinStatus).mockResolvedValue({
        success: true,
        data: {
          enabled: true,
          stats: {
            checked_in_today: false,
            total_checkins: 1,
            total_quota: 0,
            checkin_count: 1,
            records: [{ checkin_date: '2026-12-01', quota_awarded: 0 }],
          },
        },
      })
      const user = userEvent.setup()
      renderCheckinCard()
      const record = await screen.findByRole('button', {
        name: /December 1, 2026.*Checked in/,
      })
      expect(record).toHaveClass('aspect-square')
      expect(
        screen.getByText('12', { selector: 'time[aria-current="date"]' })
      ).toBeVisible()
      const previous = screen.getByRole('button', { name: 'November 2026' })
      previous.focus()
      await user.keyboard('{Enter}')
      expect(
        await screen.findByRole('heading', { name: 'November 2026' })
      ).toBeVisible()
      expect(screen.queryByRole('button', { name: /Checked in/ })).toBeNull()
      await user.click(
        await screen.findByRole('button', { name: 'December 2026' })
      )
      expect(
        await screen.findByRole('heading', { name: 'December 2026' })
      ).toBeVisible()
    } finally {
      vi.useRealTimers()
    }
  })

  it('updates the weekday labels with the interface language', async () => {
    vi.mocked(getCheckinStatus).mockResolvedValue({
      success: true,
      data: {
        enabled: true,
        stats: {
          checked_in_today: false,
          total_checkins: 0,
          total_quota: 0,
          checkin_count: 0,
          records: [],
        },
      },
    })
    const original = i18next.language
    renderCheckinCard()
    try {
      for (const language of [
        'zhCN',
        'zhTW',
        'en',
        'fr',
        'ja',
        'ru',
        'vi',
        'invalid_locale',
      ]) {
        await i18next.changeLanguage(language)
        const sunday = new Intl.DateTimeFormat(toIntlLocale(language), {
          weekday: 'short',
        }).format(new Date(2026, 0, 4))
        expect(await screen.findByText(sunday)).toBeVisible()
      }
    } finally {
      await i18next.changeLanguage(original)
    }
  })

  it('announces the calendar-month reward and confirms chances when the month is completed', async () => {
    vi.mocked(getCheckinStatus).mockResolvedValue({
      success: true,
      data: {
        enabled: true,
        stats: {
          checked_in_today: false,
          total_checkins: 0,
          total_quota: 0,
          checkin_count: 0,
          records: [],
        },
      },
    })
    vi.mocked(performCheckin).mockResolvedValue({
      success: true,
      data: { quota_awarded: 1000, lottery_chances_awarded: 10 },
    })

    const user = userEvent.setup()
    renderCheckinCard()

    const hint = await screen.findByText(
      'Daily check-ins earn random quota rewards. A full calendar month also earns 10 lottery chances.'
    )
    expect(hint).toBeVisible()
    expect(hint).not.toHaveClass('line-clamp-2')
    expect(
      screen.queryByText('Today', { selector: 'span' })
    ).not.toBeInTheDocument()
    expect(hint.closest('button')).toBeNull()
    expect(screen.getByRole('time', { current: 'date' })).toHaveClass(
      'aspect-square'
    )
    const collapseButton = screen.getByRole('button', {
      name: /Daily Check-in/,
    })
    expect(collapseButton).toHaveAttribute('aria-expanded', 'true')
    await user.click(collapseButton)
    expect(collapseButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(
      await screen.findByRole('button', { name: 'Check in now' })
    )

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('Monthly check-in reward: 10 lottery chances')
    )
  })
})

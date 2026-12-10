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
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
      if (checkedToday) {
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
    const calendarDates = screen
      .getAllByRole('button')
      .filter((button) => /^\d+$/.test(button.textContent ?? ''))
    expect(calendarDates.length).toBeGreaterThanOrEqual(35)
    expect(calendarDates.length).toBeLessThanOrEqual(42)
    expect(
      calendarDates.every((button) =>
        button.classList.contains('aspect-square')
      )
    ).toBe(true)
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

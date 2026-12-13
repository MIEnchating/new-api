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
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { TopUpStats } from '../index'

it('searches for an order without expanding filters and keeps the selected types and statuses', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [], total: 0 } },
  })
  render(
    <QueryClientProvider client={client}>
      <TopUpStats />
    </QueryClientProvider>
  )
  const title = screen.getByRole('heading', { name: 'Order Management' })
  expect(title.querySelector('svg, img')).toBeNull()
  await screen.findByText('No billing records found')
  const expand = screen.getByRole('button', { name: /Expand/ })
  expect(expand).toHaveAttribute('aria-expanded', 'false')
  await user.type(
    screen.getByRole('textbox', { name: 'Search by order number...' }),
    'PAY-111'
  )
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/topup/stats', {
      params: expect.objectContaining({
        keyword: 'PAY-111',
        types: 'online_topup,redemption',
        status: 'success,refund_pending,refund_confirmed,refunded',
      }),
    })
  )
  await user.click(expand)
  expect(screen.getByRole('button', { name: /Collapse/ })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByRole('button', { name: /Invoice status/ })).toBeVisible()
})

it.each(['desktop', 'mobile'])(
  'keeps the quota summary inside the search panel below the filters on %s',
  async (layout) => {
    if (layout === 'mobile') {
      const media = window.matchMedia
      vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
        ...media(query),
        matches: query === '(max-width: 640px)' || media(query).matches,
      }))
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { items: [], total: 0 } },
    })
    render(
      <QueryClientProvider client={client}>
        <TopUpStats />
      </QueryClientProvider>
    )
    const results = await screen.findByText('No billing records found')
    const orderNumber = screen.getByRole('textbox', {
      name: 'Search by order number...',
    })
    const summary = screen.getByText('Total Quota')
    const panel = orderNumber.parentElement?.closest('.border')
    expect(panel).toContainElement(summary)
    expect(panel).toContainElement(
      screen.getByRole('button', { name: 'Search' })
    )
    expect(panel).not.toContainElement(results)
    expect(orderNumber.compareDocumentPosition(summary)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(summary.compareDocumentPosition(results)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  }
)

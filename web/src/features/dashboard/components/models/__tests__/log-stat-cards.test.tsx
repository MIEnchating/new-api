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
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_DASHBOARD_CHART_PREFERENCES } from '@/features/dashboard/constants'
import { api } from '@/lib/api'

import { ModelCharts } from '../model-charts'

vi.mock('@visactor/react-vchart', () => ({ VChart: () => null }))
vi.mock('@visactor/vchart', () => ({
  ThemeManager: { setCurrentTheme: vi.fn() },
}))

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
afterEach(() => client.clear())

function renderStatistics(tokenName = 'primary') {
  return (
    <QueryClientProvider client={client}>
      <ModelCharts
        filters={{
          start_timestamp: new Date(3600_000),
          end_timestamp: new Date(10800_000),
          time_granularity: 'hour',
          token_name: tokenName,
        }}
        preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
      />
    </QueryClientProvider>
  )
}

describe('model log statistics', () => {
  it('shows separate cache totals without adding them again to total tokens', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            model_name: 'model',
            created_at: 3600,
            token_used: 100,
            cache_read_tokens: 20,
            cache_creation_tokens: 5,
          },
          {
            model_name: 'model',
            created_at: 7200,
            token_used: 200,
            cache_read_tokens: 40,
            cache_creation_tokens: 10,
          },
          { model_name: 'model', created_at: 10800, token_used: 50 },
        ],
      },
    })
    const view = render(renderStatistics())
    expect(view.container.querySelector('[aria-busy=true]')).toBeInTheDocument()
    expect(
      await screen.findByRole('tab', { name: 'Cache Read' })
    ).toHaveTextContent('60')
    expect(screen.getByRole('tab', { name: 'Cache Write' })).toHaveTextContent(
      '15'
    )
    expect(screen.getByRole('tab', { name: 'Tokens' })).toHaveTextContent('350')
    expect(
      view.container.querySelector('[aria-busy=true]')
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('tab', { name: 'Requests' })
    ).toHaveAccessibleDescription(/Average RPM/)
    expect(
      screen.getByRole('tab', { name: 'Tokens' })
    ).toHaveAccessibleDescription(/Average TPM/)
    expect(
      screen.getByText(
        'Cache usage is recorded only after the upgrade; historical data is not backfilled.'
      )
    ).toBeTruthy()
  })

  it('uses zero for historical rows and ignores invalid cache counters', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: [
          { model_name: 'model', created_at: 3600, token_used: 100 },
          {
            model_name: 'model',
            created_at: 7200,
            cache_read_tokens: -20,
            cache_creation_tokens: Number.NaN,
          },
          {
            model_name: 'model',
            created_at: 10800,
            cache_read_tokens: Number.POSITIVE_INFINITY,
          },
        ],
      },
    })
    render(renderStatistics())
    expect(
      await screen.findByRole('tab', { name: 'Cache Read' })
    ).toHaveAttribute('title', 'Cache Read · 0')
    expect(screen.getByRole('tab', { name: 'Cache Write' })).toHaveAttribute(
      'title',
      'Cache Write · 0'
    )
  })

  it('shows the error without reusing cache totals from another token when filtering fails', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            { model_name: 'model', created_at: 3600, cache_read_tokens: 20 },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('statistics unavailable'))
    const view = render(renderStatistics())
    expect(
      await screen.findByRole('tab', { name: 'Cache Read' })
    ).toHaveTextContent('20')
    view.rerender(renderStatistics('backup'))
    expect(await screen.findByText('Failed to query statistics')).toBeVisible()
    expect(get).toHaveBeenLastCalledWith(
      '/api/data/self',
      expect.objectContaining({
        params: expect.objectContaining({ token_name: 'backup' }),
      })
    )
    expect(
      screen.queryByRole('tab', { name: 'Cache Read' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'Cache Write' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  })
})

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
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import { ChannelMonitorSettingsSection } from '@/features/system-settings/operations/channel-monitor-settings-section'
import { api } from '@/lib/api'
import { Route as SiteStatusRoute } from '@/routes/site-status'
import { useAuthStore } from '@/stores/auth-store'

import { StatusMonitor } from '..'
import { CacheMonitor } from '../cache-monitor'
import { SiteStatus } from '../site-status'
import { defaultHealthThresholds, type CacheMetricsResponse } from '../types'

async function renderSiteStatus(
  access: {
    enabled: boolean
    requireAuth: boolean
    tabs?: Partial<Record<'intelligence' | 'uptime' | 'official', boolean>>
  } = { enabled: true, requireAuth: false },
  initialTab: 'site-status' | 'intelligence' = 'site-status'
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  if (initialTab === 'site-status') {
    client.setQueryDefaults(['status-monitor', 'intelligence', 'results'], {
      staleTime: Infinity,
    })
    client.setQueryData(['status-monitor', 'intelligence', 'results'], {
      history: [],
    })
  }
  client.setQueryData(['status'], {
    HeaderNavModules: { siteStatus: access },
    SidebarModulesAdmin: '{"console":{"enabled":false,"status":false}}',
  })
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()()
  const page = createRoute({
    getParentRoute: () => root,
    path: '/site-status/',
    beforeLoad: (options) =>
      SiteStatusRoute.options.beforeLoad?.({
        ...options,
        routeId: '/site-status/',
      }),
    component: SiteStatus,
  })
  const home = createRoute({ getParentRoute: () => root, path: '/' })
  const login = createRoute({ getParentRoute: () => root, path: '/sign-in' })
  const router = createRouter({
    routeTree: root.addChildren([page, home, login]),
    context: { queryClient: client },
    history: createMemoryHistory({ initialEntries: ['/site-status'] }),
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  if (initialTab === 'site-status') {
    const tab = screen.queryByRole('tab', { name: 'Site status' })
    if (tab) fireEvent.click(tab)
  }
  return { ...view, router, client }
}

describe('status page separation', () => {
  it('keeps intelligence update time and refresh beside the page tabs when switching status pages', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      let data: unknown = ''
      if (url === '/api/status-monitor/intelligence/results') {
        data = { history: [] }
      }
      if (url === '/api/status-monitor/providers') data = { providers: [] }
      if (url === '/api/uptime/status') data = []
      return { data: { success: true, data } }
    })
    const view = await renderSiteStatus(
      {
        enabled: true,
        requireAuth: false,
        tabs: { intelligence: true, uptime: true, official: true },
      },
      'intelligence'
    )
    const user = userEvent.setup()
    try {
      await screen.findByText('No intelligence test results yet')
      const header = screen
        .getByRole('tab', { name: 'Intelligence testing' })
        .closest('[role="tablist"]')?.parentElement
      if (!header) throw new Error('Expected the status page tab header')
      expect(header).toHaveClass('sm:flex-row', 'sm:items-center')
      for (const tab of within(header).getAllByRole('tab')) {
        expect(tab).toHaveClass(
          'data-active:bg-primary',
          'data-active:text-primary-foreground'
        )
      }
      expect(within(header).getByText(/Updated/)).toBeVisible()
      expect(
        within(header).getByRole('button', { name: 'Refresh' })
      ).toBeVisible()
      expect(
        within(
          screen.getByRole('region', { name: 'Intelligence test history' })
        ).queryByRole('button', { name: 'Refresh' })
      ).not.toBeInTheDocument()

      get.mockClear()
      await user.click(within(header).getByRole('button', { name: 'Refresh' }))
      await waitFor(() =>
        expect(
          get.mock.calls.filter(
            ([url]) => url === '/api/status-monitor/intelligence/results'
          )
        ).toHaveLength(1)
      )
      for (const tab of [
        'Site status',
        'Official status',
        'Intelligence testing',
      ]) {
        await user.click(screen.getByRole('tab', { name: tab }))
        await waitFor(() => {
          expect(
            within(header).getAllByRole('button', { name: /Refresh/ })
          ).toHaveLength(1)
          expect(within(header).getByText(/Updated/)).toBeVisible()
        })
      }
    } finally {
      view.unmount()
      view.client.clear()
    }
  })

  it.each([
    ['uptime', 'Site status', '/api/uptime/status'],
    ['official', 'Official status', '/api/status-monitor/providers'],
    [
      'intelligence',
      'Intelligence testing',
      '/api/status-monitor/intelligence/results',
    ],
  ] as const)(
    'only the enabled %s tab is displayed and fetches data',
    async (tab, label, endpoint) => {
      const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
        let data: unknown = { history: [], providers: [] }
        if (url === '/api/notice') data = ''
        if (url === '/api/uptime/status') data = []
        return { data: { success: true, data } }
      })
      await renderSiteStatus(
        {
          enabled: true,
          requireAuth: false,
          tabs: {
            intelligence: false,
            uptime: false,
            official: false,
            [tab]: true,
          },
        },
        'intelligence'
      )
      expect(screen.getByRole('tab', { name: label })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      for (const other of [
        'Site status',
        'Official status',
        'Intelligence testing',
      ].filter((value) => value !== label)) {
        expect(
          screen.queryByRole('tab', { name: other })
        ).not.toBeInTheDocument()
      }
      await waitFor(() =>
        expect(get.mock.calls.some(([url]) => url === endpoint)).toBe(true)
      )
      expect(
        get.mock.calls
          .map(([url]) => url)
          .filter(
            (url) =>
              url.startsWith('/api/status-monitor/') ||
              url === '/api/uptime/status'
          )
      ).toEqual([endpoint])
    }
  )

  it('disabling every tab removes access to the page and fetches no monitor data', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: true, data: '' } })
    const rendered = await renderSiteStatus({
      enabled: true,
      requireAuth: false,
      tabs: { intelligence: false, uptime: false, official: false },
    })
    expect(rendered.router.state.location.pathname).toBe('/')
    expect(
      get.mock.calls.some(
        ([url]) =>
          url.startsWith('/api/status-monitor/') || url === '/api/uptime/status'
      )
    ).toBe(false)
  })

  it('hiding the selected tab switches to the first visible tab; hiding the page removes its content', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: { success: true, data: url === '/api/notice' ? '' : [] },
    }))
    const rendered = await renderSiteStatus()
    expect(screen.getByRole('tab', { name: 'Site status' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    act(() => {
      rendered.client.setQueryData(['status'], {
        HeaderNavModules: {
          siteStatus: {
            enabled: true,
            requireAuth: false,
            tabs: { intelligence: true, uptime: false, official: false },
          },
        },
      })
    })
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Intelligence testing' })
      ).toHaveAttribute('aria-selected', 'true')
    )
    expect(
      screen.queryByRole('tab', { name: 'Site status' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => {
      rendered.client.setQueryData(['status'], {
        HeaderNavModules: { siteStatus: false },
      })
    })
    await waitFor(() =>
      expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    )
    expect(
      screen.getByText('The site status page is unavailable.')
    ).toBeVisible()
  })

  it('site status requests real traffic and shows success rates instead of probe uptime', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        request_stats: {
          '5m': { avg_ttft_ms: 9999 },
          by_group: {
            default: {
              '5m': { avg_ttft_ms: 11371 },
              '30m': { avg_ttft_ms: 8120 },
              '1h': {
                avg_ttft_ms: 7416,
                ttft_p50_ms: 6483,
                ttft_p90_ms: 15300,
                ttft_p95_ms: 24416,
              },
            },
          },
        },
        data:
          url === '/api/notice'
            ? ''
            : [
                {
                  categoryName: 'requests',
                  monitors: [
                    {
                      name: 'default',
                      group: 'default',
                      status: 2,
                      uptime: 0.8,
                      uptime5m: 0.5,
                      uptime30m: 0.75,
                      uptime1h: 0.8,
                      ping: 1500,
                      lastChecked: '2026-10-22T00:00:00Z',
                      heartbeats: [
                        { time: '2026-10-22T00:00:00Z', status: 1, ping: 1000 },
                        { time: '2026-10-22T00:00:00Z', status: 0, ping: 1000 },
                      ],
                    },
                  ],
                },
              ],
      },
    }))
    await renderSiteStatus()
    const card = await screen.findByRole('article')
    expect(get).toHaveBeenCalledWith('/api/uptime/status', {
      params: { source: 'requests' },
    })
    expect(within(card).getByText('5-minute success rate')).toBeVisible()
    expect(within(card).getByText('50.00%')).toBeVisible()
    expect(within(card).getByText('30-minute success rate')).toBeVisible()
    expect(within(card).getByText('75.00%')).toBeVisible()
    expect(within(card).queryByText(/1-hour|User TTFT/)).not.toBeInTheDocument()
    expect(within(card).queryByText('80.00%')).not.toBeInTheDocument()
    expect(screen.queryByText(/past hour|5,000/)).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Statistics cover the last 5 and 30 minutes/)
    ).not.toBeInTheDocument()
    for (const [label, value] of [
      ['5-minute average TTFT', '11.371 s'],
      ['30-minute average TTFT', '8.120 s'],
    ]) {
      expect(within(card).getByText(label).parentElement).toHaveTextContent(
        value
      )
    }
    expect(within(card).getByText('1500 ms')).toBeVisible()
    expect(within(card).getByText('Degraded performance')).toBeVisible()
    expect(within(card).queryByText('24-hour uptime')).not.toBeInTheDocument()
    expect(within(card).getByLabelText('Request history')).toBeVisible()
  })

  it.each([1, 3, 50])(
    'places the newest of %i requests at the right edge and uses light green for empty slots',
    async (count) => {
      const heartbeats = Array.from({ length: count }, (_, index) => ({
        time: new Date(Date.UTC(2026, 10, 10, 10, index)).toISOString(),
        status: index === count - 1 ? 0 : 1,
        msg: `Request ${index + 1}`,
      })).reverse()
      vi.spyOn(api, 'get').mockImplementation(async (url) => ({
        data: {
          success: true,
          data:
            url === '/api/uptime/status'
              ? [
                  {
                    categoryName: 'requests',
                    monitors: [{ name: 'API', status: 1, heartbeats }],
                  },
                ]
              : '',
        },
      }))
      await renderSiteStatus()
      const timeline = await screen.findByLabelText('Request history')
      expect(
        screen.getByText('30-minute average TTFT').parentElement
      ).toHaveTextContent('--')
      expect(timeline.children).toHaveLength(48)
      expect(timeline.lastElementChild).toHaveAttribute(
        'aria-label',
        expect.stringContaining(`Request ${count}`)
      )
      const requests = within(timeline).getAllByLabelText(/Status:/)
      expect(requests).toHaveLength(Math.min(count, 48))
      expect(requests[0]).toHaveAttribute(
        'aria-label',
        expect.stringContaining(`Request ${Math.max(1, count - 47)}`)
      )
      if (count < 48) {
        expect(timeline.firstElementChild).toHaveClass('bg-success/25')
        expect(timeline.firstElementChild).toHaveAttribute(
          'aria-hidden',
          'true'
        )
        expect(timeline.firstElementChild).not.toHaveAttribute('tabindex')
      }
      expect(screen.getByText('Latest request')).toBeVisible()
    }
  )

  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    useAuthStore.getState().auth.reset()
    useAuthStore.setState((state) => ({
      auth: { ...state.auth, bootstrapState: 'complete' },
    }))
  })

  afterEach(() => {
    useAuthStore.getState().auth.reset()
  })

  it('pending uptime data shows a non-scrolling skeleton until content is ready', async () => {
    let resolveResponse!: (value: {
      data: { success: boolean; data: [] }
    }) => void
    const response = new Promise<{ data: { success: boolean; data: [] } }>(
      (resolve) => {
        resolveResponse = resolve
      }
    )
    vi.spyOn(api, 'get').mockImplementation((url) =>
      url === '/api/uptime/status'
        ? response
        : Promise.resolve({ data: { success: true, data: '' } })
    )
    await renderSiteStatus()
    const main = screen.getByRole('main')
    expect(main).toHaveAttribute('aria-busy', 'true')
    const skeleton = main.querySelector('[data-slot="site-status-skeleton"]')
    expect(skeleton).toHaveClass('overflow-clip')
    expect(skeleton?.parentElement).toHaveClass('overflow-clip')
    expect(screen.getByRole('button', { name: /Refresh/ })).toBeDisabled()
    resolveResponse({ data: { success: true, data: [] } })
    await waitFor(() => expect(main).toHaveAttribute('aria-busy', 'false'))
    expect(
      main.querySelector('[data-slot="site-status-skeleton"]')
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByText('No requests recorded in the past 30 minutes.')
      ).toBeVisible()
    )
  })

  it('opening site status uses its own top-level route and public header', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: { success: true, data: url === '/api/notice' ? '' : [] },
    }))
    const rendered = await renderSiteStatus()
    expect(
      await screen.findByRole('main', { name: 'Site status' })
    ).toBeVisible()
    expect(screen.getAllByRole('banner')).toHaveLength(1)
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(
      screen.getByRole('button', { name: 'Toggle navigation menu' })
        .parentElement
    ).toHaveClass('lg:hidden')
    expect(
      screen.queryByRole('button', { name: 'Toggle Sidebar' })
    ).not.toBeInTheDocument()
    expect(
      rendered.container.querySelector('[data-slot="sidebar"]')
    ).not.toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveClass('overflow-hidden', 'h-full')
    expect(screen.getByRole('main').parentElement).toHaveClass(
      'fixed',
      'inset-0',
      'overflow-hidden',
      'pt-16'
    )
    expect(
      screen.queryByRole('heading', { name: 'Site status' })
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Service health')).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Live service availability, response times, and uptime history.'
      )
    ).not.toBeInTheDocument()
  })

  it.each([
    [{ enabled: false, requireAuth: false }, '/'],
    [{ enabled: true, requireAuth: true }, '/sign-in'],
  ])(
    'site status route enforces its own navigation configuration (%j)',
    async (access, destination) => {
      const rendered = await renderSiteStatus(access)
      expect(rendered.router.state.location.pathname).toBe(destination)
      rendered.unmount()
    }
  )

  it('site status shows uptime alone and refreshes only uptime data', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: { success: true, data: url === '/api/notice' ? '' : [] },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()

    expect(screen.getByRole('main', { name: 'Site status' })).toBeVisible()
    await waitFor(() =>
      expect(
        screen.getByText('No requests recorded in the past 30 minutes.')
      ).toBeVisible()
    )
    expect(
      screen.queryByRole('tab', { name: 'Cache analytics' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Official status' })).toBeVisible()

    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() =>
      expect(
        get.mock.calls.filter(([url]) => url === '/api/uptime/status')
      ).toHaveLength(2)
    )
    expect(
      get.mock.calls.map(([url]) => url).filter((url) => url !== '/api/notice')
    ).toEqual(['/api/uptime/status', '/api/uptime/status'])
  })

  it('opens intelligence testing first by default for visitors without settings or execution controls', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/status-monitor/intelligence/results'
            ? { history: [] }
            : url === '/api/notice'
              ? ''
              : [],
      },
    }))
    const view = await renderSiteStatus(undefined, 'intelligence')
    try {
      const tabs = screen.getAllByRole('tab')
      expect(tabs.slice(0, 3).map((tab) => tab.textContent)).toEqual([
        'Intelligence testing',
        'Site status',
        'Official status',
      ])
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
      expect(
        await screen.findByText('No intelligence test results yet')
      ).toBeVisible()
      expect(screen.queryByLabelText('Prompt')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Run now' })
      ).not.toBeInTheDocument()
    } finally {
      view.unmount()
    }
  })

  it('status monitor retains cache analytics without loading official or site status', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockResolvedValue({ data: { success: false } })
    render(<StatusMonitor />)
    const title = screen.getByRole('heading', { name: 'Channel Monitor' })
    expect(title).toBeVisible()
    expect(title.querySelector('svg, img')).toBeNull()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith('/api/status-monitor/cache', {
        params: { hours: 24 },
      })
    )
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      '/api/status-monitor/cache',
    ])
  })

  it('official status loads on selection and refreshes independently on the public page', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/notice') return { data: { success: true, data: '' } }
      if (url === '/api/status-monitor/providers') {
        return {
          data: {
            success: true,
            data: {
              providers: [
                {
                  provider: 'openai',
                  available: true,
                  indicator: 'none',
                  description: '',
                  status_url: 'https://status.openai.com',
                  subscribe_url: '',
                  checked_at: '',
                  components: [],
                  incidents: [],
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: [] } }
    })
    const user = userEvent.setup()
    await renderSiteStatus()
    expect(
      get.mock.calls.some(([url]) => url === '/api/status-monitor/providers')
    ).toBe(false)
    await user.click(screen.getByRole('tab', { name: 'Official status' }))
    expect(await screen.findByText('No active incidents')).toBeVisible()
    const panel = screen.getByRole('tabpanel', { name: 'Official status' })
    expect(panel).toHaveClass('min-w-0', 'overflow-x-hidden', 'overflow-y-auto')
    expect(screen.getByRole('main').parentElement).toHaveClass(
      'fixed',
      'inset-0',
      'overflow-hidden'
    )
    expect(within(panel).getByRole('article').parentElement).not.toHaveClass(
      'xl:grid-cols-3'
    )
    expect(panel).not.toContainElement(
      screen.getByRole('tab', { name: 'Official status' })
    )
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() =>
      expect(
        get.mock.calls.filter(
          ([url]) => url === '/api/status-monitor/providers'
        )
      ).toHaveLength(2)
    )
    expect(
      get.mock.calls.filter(([url]) => url === '/api/uptime/status')
    ).toHaveLength(1)
    expect(
      screen.queryByRole('heading', { name: 'Official provider status' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Site status' }))
    await waitFor(() =>
      expect(
        screen.getByText('No requests recorded in the past 30 minutes.')
      ).toBeVisible()
    )
  })

  it('official status errors can be retried without replacing the site monitors', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/status-monitor/providers') {
        return { data: { success: false } }
      }
      return { data: { success: true, data: url === '/api/notice' ? '' : [] } }
    })
    const user = userEvent.setup()
    await renderSiteStatus()
    await user.click(screen.getByRole('tab', { name: 'Official status' }))
    expect(await screen.findByText('Official status unavailable')).toBeVisible()
    get.mockResolvedValue({ data: { success: true, data: { providers: [] } } })
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() =>
      expect(
        get.mock.calls.filter(
          ([url]) => url === '/api/status-monitor/providers'
        )
      ).toHaveLength(2)
    )
    await user.click(screen.getByRole('tab', { name: 'Site status' }))
    await waitFor(() =>
      expect(
        screen.getByText('No requests recorded in the past 30 minutes.')
      ).toBeVisible()
    )
  })

  it('only monitor cards scroll below fixed group tabs and filtering updates the cards', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/notice'
            ? ''
            : [
                {
                  categoryName: 'API',
                  monitors: [
                    {
                      name: 'Primary API',
                      group: 'Core',
                      status: 1,
                      uptime: 1,
                    },
                    {
                      name: 'Image API',
                      group: 'Images',
                      status: 0,
                      uptime: 0.98,
                    },
                  ],
                },
              ],
      },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    const main = screen.getByRole('main')
    const cards = await within(main).findAllByRole('article')
    expect(within(main).queryByRole('status')).not.toBeInTheDocument()
    const panel = within(main).getByRole('tabpanel', { name: 'All 2' })
    expect(panel).toHaveClass(
      'min-h-0',
      'overflow-y-auto',
      'overscroll-contain'
    )
    expect(panel).not.toContainElement(
      within(main).getByRole('tab', { name: 'All 2' }).closest('[role=tablist]')
    )
    expect(panel).not.toContainElement(
      within(main).getByRole('button', { name: /Refresh/ })
    )
    expect(within(main).queryByText('Total monitors')).not.toBeInTheDocument()
    expect(
      within(main).queryByText('Affected monitors')
    ).not.toBeInTheDocument()
    expect(within(main).queryByText('Average uptime')).not.toBeInTheDocument()
    const tabList = within(main)
      .getByRole('tab', { name: 'All 2' })
      .closest<HTMLElement>('[role=tablist]')
    if (!tabList) throw new Error('Group tab list is missing')
    expect(tabList).toHaveClass('w-full', 'gap-1.5', 'overflow-x-auto')
    expect(tabList.parentElement?.parentElement).toHaveClass(
      'flex-col',
      'md:flex-row'
    )
    expect(tabList.parentElement?.parentElement).toContainElement(
      within(main).getByRole('searchbox')
    )
    const allTab = within(tabList).getByRole('tab', { name: 'All 2' })
    expect(allTab).toHaveClass('data-active:bg-primary/10')
    expect(allTab).toHaveAttribute('aria-selected', 'true')
    expect(within(allTab).getByText('2')).toHaveClass(
      'rounded-md',
      'tabular-nums'
    )
    expect(cards).toHaveLength(2)
    expect(cards[0].parentElement).toHaveClass(
      'grid',
      'md:grid-cols-2',
      'xl:grid-cols-3'
    )
    await user.click(screen.getByRole('tab', { name: /Core/ }))
    expect(within(main).getAllByRole('article')).toHaveLength(1)
    expect(
      within(main).getByRole('button', { name: /Primary API/ })
    ).toBeVisible()
    expect(
      within(main).queryByRole('button', { name: /Image API/ })
    ).not.toBeInTheDocument()
    expect(within(main).queryByRole('status')).not.toBeInTheDocument()
  })

  it('refreshing an open monitor updates its details without replacing the service card', async () => {
    let refreshed = false
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/notice'
            ? ''
            : [
                {
                  categoryName: 'Primary',
                  monitors: [
                    {
                      id: 7,
                      name: refreshed ? 'Renamed API' : 'Primary API',
                      group: 'default',
                      status: refreshed ? 0 : 1,
                      uptime: 1,
                      lastChecked: refreshed
                        ? '2026-09-14T11:00:00Z'
                        : '2026-09-14T10:00:00Z',
                    },
                  ],
                },
              ],
      },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    const card = await screen.findByRole('button', { name: /Primary API/ })
    await user.click(card)
    expect(await screen.findByRole('dialog')).toHaveTextContent('Primary API')
    refreshed = true
    // Exercise the toolbar's refresh callback while the drawer is open, as the timer does.
    fireEvent.click(
      screen.getByRole('button', { name: /Refresh/, hidden: true })
    )
    await waitFor(() =>
      expect(screen.getByRole('dialog')).toHaveTextContent('Renamed API')
    )
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
    )
    const renamed = await screen.findByRole('button', { name: /Renamed API/ })
    expect(renamed).toBe(card)
    expect(renamed).toHaveTextContent('Down')
  })

  it('removing an open monitor closes its drawer and later restoration does not reopen it', async () => {
    let available = true
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/notice'
            ? ''
            : [
                {
                  categoryName: 'Primary',
                  monitors: available
                    ? [{ id: 7, name: 'Primary API', status: 1, uptime: 1 }]
                    : [],
                },
              ],
      },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    await user.click(await screen.findByRole('button', { name: /Primary API/ }))
    await screen.findByRole('dialog')
    available = false
    fireEvent.click(
      screen.getByRole('button', { name: /Refresh/, hidden: true })
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    available = true
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await screen.findByRole('button', { name: /Primary API/ })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('failed refresh keeps the last monitors visible with an error and supports recovery', async () => {
    let fail = false
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data:
        url === '/api/notice'
          ? { success: true, data: '' }
          : {
              success: !fail,
              data: [
                {
                  categoryName: 'Primary',
                  monitors: [
                    {
                      name: 'Primary API',
                      group: 'default',
                      status: 1,
                      uptime: 1,
                    },
                  ],
                },
              ],
            },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    await screen.findByRole('button', { name: /Primary API/ })
    fail = true
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh failed')
    expect(screen.getByRole('button', { name: /Primary API/ })).toBeVisible()
    fail = false
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    )
  })

  it('a degraded uptime response shows a load error instead of claiming no monitors are configured', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/notice' ? '' : [],
        degraded: true,
      },
    }))
    await renderSiteStatus()
    expect(
      await screen.findByText('Failed to load status monitoring data')
    ).toBeVisible()
    expect(
      screen.queryByText('No requests recorded in the past 30 minutes.')
    ).not.toBeInTheDocument()
  })

  it('search filters monitors within the selected group and empty results can be cleared', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/notice'
            ? ''
            : [
                {
                  categoryName: 'Primary',
                  monitors: [
                    {
                      id: 1,
                      name: 'Text API',
                      group: 'Core',
                      status: 1,
                      uptime: 1,
                    },
                    {
                      id: 2,
                      name: 'Image API',
                      group: 'Media',
                      status: 1,
                      uptime: 1,
                    },
                  ],
                },
              ],
      },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    const search = await screen.findByRole('searchbox', {
      name: 'Search monitors',
    })
    await user.type(search, 'image')
    expect(screen.getByRole('button', { name: /Image API/ })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Text API/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Core 1' }))
    expect(screen.getByText('No matching results')).toBeVisible()
    await user.clear(search)
    expect(screen.getByRole('button', { name: /Text API/ })).toBeVisible()
  })

  it('failed uptime responses show a retryable error without a healthy service banner', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data:
        url === '/api/notice'
          ? { success: true, data: '' }
          : { success: false },
    }))
    const user = userEvent.setup()
    await renderSiteStatus()
    await waitFor(() =>
      expect(
        screen.getByText('Failed to load status monitoring data')
      ).toBeVisible()
    )
    expect(
      within(screen.getByRole('main')).queryByRole('status')
    ).not.toBeInTheDocument()
    get.mockResolvedValue({ data: { success: true, data: [] } })
    await user.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() =>
      expect(
        screen.getByText('No requests recorded in the past 30 minutes.')
      ).toBeVisible()
    )
  })
})

describe('user channel monitor', () => {
  it('shows overall metrics and colors intervals by health score while protecting private counts', async () => {
    const response: CacheMetricsResponse = {
      success: true,
      data: {
        start_ts: 0,
        end_ts: 7200,
        bucket_seconds: 3600,
        baseline: 85,
        counts_visible: false,
        all_groups: true,
        available_groups: ['Active', 'Empty'],
        display_groups: ['Active', 'Empty'],
        summary: {
          health: {
            overall: 'healthy',
            error_rate: 'healthy',
            ttft: 'healthy',
            cache: 'healthy',
            score: 90,
            error_rate_percent: 4.9,
            avg_ttft_ms: 5000,
          },
          has_data: true,
          cache_hit_rate: 86.5,
        },
        groups: [
          {
            group: 'Active',
            health: {
              overall: 'critical',
              error_rate: 'critical',
              ttft: 'healthy',
              cache: 'healthy',
              score: 20,
              error_rate_percent: 30,
              avg_ttft_ms: 1000,
            },
            has_data: true,
            cache_hit_rate: 95,
            cached_tokens: 120,
            avg_tps: 12,
            series: [
              {
                ts: 3600,
                health: {
                  overall: 'critical',
                  error_rate: 'critical',
                  ttft: 'healthy',
                  cache: 'healthy',
                  score: 20,
                  error_rate_percent: 30,
                  avg_ttft_ms: 1000,
                },
                has_data: true,
                cache_hit_rate: 95,
                cached_tokens: 120,
                avg_tps: 12,
                request_count: 100,
                hit_count: 95,
              },
              {
                ts: 7200,
                health: {
                  overall: 'critical',
                  error_rate: 'critical',
                  ttft: 'unknown',
                  cache: 'unknown',
                  score: 0,
                  error_rate_percent: 100,
                  avg_ttft_ms: null,
                },
                has_data: false,
                cache_hit_rate: 0,
                cached_tokens: 0,
                avg_tps: 0,
              },
            ],
          },
        ],
      },
    }
    const user = userEvent.setup()
    const rendered = render(
      <CacheMonitor
        response={response}
        loading={false}
        failed={false}
        onRefresh={() => {}}
      />
    )
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.getAllByRole('article')[0].parentElement).toHaveClass(
      'grid-cols-3'
    )
    expect(screen.getByText('60 min intervals')).toBeVisible()
    expect(
      within(screen.getByRole('article', { name: 'Success rate' })).getByText(
        '95.1%'
      )
    ).toBeVisible()
    expect(
      within(screen.getByRole('article', { name: 'Average TTFT' })).getByText(
        '5.0 s'
      )
    ).toBeVisible()
    expect(
      within(screen.getByRole('article', { name: 'Cache rate' })).getByText(
        '86.5%'
      )
    ).toBeVisible()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Pulse matrix' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Line chart' })).toBeVisible()
    expect(screen.getAllByRole('article')[0].closest('section')).toHaveClass(
      'h-full',
      'overflow-hidden'
    )
    const matrix = screen.getByRole('region', { name: 'Availability trends' })
    expect(matrix).toHaveClass('min-h-0', 'overflow-auto', 'overscroll-contain')
    expect(matrix).not.toContainElement(
      screen.getByRole('tablist', { name: 'View' })
    )
    expect(matrix).not.toContainElement(screen.getAllByRole('article')[0])
    expect(matrix).not.toContainElement(screen.getByText('Healthy (≥80)'))
    expect(screen.queryByText('Cache hits')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Line chart' }))
    expect(screen.getByRole('tabpanel', { name: 'Line chart' })).toBeVisible()
    expect(
      screen.queryByRole('combobox', { name: 'Group' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'Overall channel trend' })
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Pulse matrix' }))
    const table = screen.getByRole('table', { name: 'Channel health' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    const cells = within(rows[1]).getAllByRole('cell')
    expect(cells.map((cell) => cell.textContent)).toEqual([
      'Active',
      'Success rate70.0%',
      'Average TTFT1.0 s',
      'Cache rate95.0%',
      '',
    ])
    const pulses = cells[4]
    expect(within(pulses).getAllByRole('img')).toHaveLength(3)
    const critical = within(pulses).getByRole('img', {
      name: /Health score: 20/,
    })
    expect(critical).toHaveAccessibleName(/Critical/)
    expect(critical).not.toHaveAccessibleName(/Hits \/ Requests/)
    expect(critical.style.backgroundColor).toContain('var(--destructive)')
    expect(
      within(pulses).getByRole('img', { name: /Health score: 0/ })
    ).toHaveAccessibleName(/Success rate: 0.0%/)
    const emptyPulses = within(rows[2]).getAllByRole('cell')[4]
    expect(within(emptyPulses).getAllByRole('img')).toHaveLength(3)
    expect(
      within(emptyPulses).getAllByRole('img')[0].style.backgroundColor
    ).toBe('var(--border)')
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(within(pulses).getAllByRole('img')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Reset zoom' }))
    expect(within(pulses).getAllByRole('img')).toHaveLength(3)
    fireEvent.wheel(pulses, { deltaY: -100, ctrlKey: true })
    expect(within(pulses).getAllByRole('img')).toHaveLength(3)
    fireEvent.wheel(pulses, { deltaY: -100, clientX: 0 })
    expect(within(pulses).getAllByRole('img')).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: 'Reset zoom' }))
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toBeDisabled()
    rendered.rerender(
      <CacheMonitor
        response={{
          ...response,
          data: { ...response.data, counts_visible: true },
        }}
        loading={false}
        failed={false}
        onRefresh={() => {}}
      />
    )
    expect(
      within(pulses).getByRole('img', { name: /Health score: 20/ })
    ).not.toHaveAccessibleName(/Hits \/ Requests/)
  })
})

describe('channel monitor configuration in system settings', () => {
  it('loads saved configuration, retains drafts after a failed save, and retries only unsaved changes', async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const data = {
      baseline: 85,
      health_thresholds: defaultHealthThresholds(),
      all_groups: true,
      available_groups: ['Primary', 'Backup'],
      display_groups: ['Primary', 'Backup'],
      groups: [],
      counts_visible: true,
      start_ts: 0,
      end_ts: 7200,
      bucket_seconds: 3600,
    }
    vi.spyOn(api, 'get').mockImplementation(async () => ({
      data: { success: true, data: { ...data } },
    }))
    let failGroups = true
    const put = vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
      if (url === '/api/status-monitor/cache/health-thresholds') {
        data.health_thresholds = body as typeof data.health_thresholds
        return { data: { success: true, data: data.health_thresholds } }
      }
      if (failGroups) {
        return { data: { success: false, message: 'Settings save failed' } }
      }
      const request = body as { all_groups: boolean; groups: string[] }
      data.all_groups = request.all_groups
      data.display_groups = request.groups
      return {
        data: {
          success: true,
          data: {
            all_groups: data.all_groups,
            display_groups: data.display_groups,
          },
        },
      }
    })
    const actions = document.createElement('div')
    document.body.append(actions)
    const user = userEvent.setup()
    const rendered = render(
      <QueryClientProvider client={client}>
        <SettingsPageProvider actionsContainer={actions}>
          <ChannelMonitorSettingsSection />
        </SettingsPageProvider>
      </QueryClientProvider>
    )
    try {
      const baselineInput = await screen.findByRole('spinbutton', {
        name: 'Warning cache rate (%)',
      })
      expect(baselineInput).toHaveValue(85)
      expect(screen.getAllByRole('spinbutton')).toHaveLength(8)
      expect(
        screen.getByRole('spinbutton', { name: 'Minimum sample count' })
      ).toHaveValue(50)
      expect(
        screen.getByRole('spinbutton', { name: 'Warning TTFT (ms)' })
      ).toHaveValue(8000)
      const critical = screen.getByRole('spinbutton', {
        name: 'Critical cache rate (%)',
      })
      expect(critical).toHaveValue(60)
      await user.clear(critical)
      await user.type(critical, '90')
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))
      expect(
        await screen.findByText(
          'Critical cache rate cannot exceed the warning rate.'
        )
      ).toBeVisible()
      expect(put).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: 'Reset' }))
      expect(critical).toHaveValue(60)
      const backupDrag = screen.getByRole('button', {
        name: 'Drag Backup to reorder',
      })
      expect(backupDrag).toBeDisabled()
      await user.click(
        screen.getByRole('switch', { name: 'Automatically show all groups' })
      )
      backupDrag.focus()
      await user.keyboard('{ArrowUp}')
      const primary = screen.getByRole('checkbox', { name: 'Primary' })
      const backup = screen.getByRole('checkbox', { name: 'Backup' })
      expect(
        screen
          .getAllByRole('checkbox')
          .find((checkbox) => checkbox === primary || checkbox === backup)
      ).toBe(backup)
      await user.click(backup)
      expect(backupDrag).toBeDisabled()
      await user.clear(baselineInput)
      await user.type(baselineInput, '86')
      expect(baselineInput).toHaveValue(86)
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))
      await waitFor(() =>
        expect(put).toHaveBeenCalledWith('/api/status-monitor/cache/groups', {
          all_groups: false,
          groups: ['Primary'],
        })
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Save Changes' })
        ).toBeEnabled()
      )
      expect(screen.getByRole('checkbox', { name: 'Backup' })).not.toBeChecked()
      failGroups = false
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Save Changes' })
        ).toBeDisabled()
      )
      expect(
        put.mock.calls.filter(
          ([url]) => url === '/api/status-monitor/cache/health-thresholds'
        )
      ).toHaveLength(1)
      expect(data.health_thresholds.warning_cache_rate).toBe(86)
      expect(data.display_groups).toEqual(['Primary'])
      expect(data.all_groups).toBe(false)
      await user.click(screen.getByRole('checkbox', { name: 'Primary' }))
      expect(
        screen.getByRole('button', { name: 'Save Changes' })
      ).toBeDisabled()
      await user.click(screen.getByRole('button', { name: 'Reset' }))
      expect(screen.getByRole('checkbox', { name: 'Primary' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Backup' })).not.toBeChecked()
    } finally {
      rendered.unmount()
      client.clear()
      actions.remove()
    }
  })
})

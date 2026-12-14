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
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { checkIsActive } from '@/components/layout/lib/url-utils'
import { invalidateModelPricing } from '@/features/model-pricing/api'
import {
  parseSidebarModulesAdmin,
  serializeSidebarModulesAdmin,
} from '@/features/system-settings/maintenance/config'
import {
  MODEL_PRICING_ISSUES_QUERY_KEY,
  type ModelPricingIssue,
} from '@/features/system-settings/models/pricing-issues'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  useIsSidebarModuleVisible,
  useSidebarConfig,
} from '../use-sidebar-config'
import { useSidebarData } from '../use-sidebar-data'
import { useSidebarView } from '../use-sidebar-view'

const clients: QueryClient[] = []

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
  // Every root sidebar reads custom menu pages, including the visibility-only
  // fixtures. Keep those requests local so a late unauthenticated response
  // cannot reset the user installed by the next test.
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [] },
  })
})

afterEach(() => {
  cleanup()
  for (const client of clients) client.clear()
  clients.length = 0
  vi.unstubAllGlobals()
  useAuthStore.getState().auth.reset()
})

function sidebarFor(admin?: object, user?: object, canConfigure = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  client.setQueryData(['status'], {
    SidebarModulesAdmin: admin ? JSON.stringify(admin) : '',
  })
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'alice',
    role: 1,
    permissions: { sidebar_settings: canConfigure },
    sidebar_modules: user ? JSON.stringify(user) : '',
  })
  function Wrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
  }
  const result = renderHook(
    () => useSidebarConfig(useSidebarData().navGroups),
    { wrapper: Wrapper }
  )
  const visibility = renderHook(
    () => ({
      invoices: useIsSidebarModuleVisible('/invoices'),
      management: useIsSidebarModuleVisible('/invoice-requests'),
    }),
    { wrapper: Wrapper }
  )
  return { ...result, visibility: visibility.result }
}

it('keeps key management available and hides owner actions for subaccounts', () => {
  const view = sidebarFor()
  act(() =>
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'child', role: 1, is_subaccount: true })
  )
  const items = view.result.current.flatMap((group) => group.items)
  for (const url of [
    '/wallet',
    '/teams',
    '/invoices',
    '/affiliate',
    '/lottery',
  ]) {
    expect(items).not.toContainEqual(expect.objectContaining({ url }))
  }
  expect(items).toContainEqual(expect.objectContaining({ url: '/keys' }))
  expect(view.visibility.current.invoices).toBe(false)
})

it('shows teams for existing personal menus and respects either visibility switch', () => {
  const legacy = { personal: { enabled: true, topup: true } }
  const hidden = { personal: { enabled: true, teams: false } }
  const team = expect.objectContaining({ url: '/teams' })
  expect(
    sidebarFor(legacy, legacy).result.current.find(
      (group) => group.id === 'personal'
    )?.items
  ).toContainEqual(team)
  for (const config of [
    sidebarFor(hidden, legacy),
    sidebarFor(legacy, hidden),
  ]) {
    expect(
      config.result.current.flatMap((group) => group.items)
    ).not.toContainEqual(team)
  }
})

describe('model detection sidebar visibility', () => {
  it('adds Model Detection to General for existing sidebar configurations', () => {
    const { result } = sidebarFor(
      { console: { enabled: true, status: true } },
      { console: { enabled: true, status: true } }
    )

    expect(
      result.current.find((group) => group.id === 'general')?.items
    ).toContainEqual(
      expect.objectContaining({
        title: 'Model Detection',
        url: '/model-detection',
      })
    )
  })

  it.each([
    [{ console: { enabled: false } }, undefined],
    [{ console: { enabled: true, model_detection: false } }, undefined],
    [undefined, { console: { enabled: true, model_detection: false } }],
  ])(
    'honors the Console and Model Detection settings (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)

      expect(result.current.flatMap((group) => group.items)).not.toContainEqual(
        expect.objectContaining({ url: '/model-detection' })
      )
    }
  )
})

describe('code animation sidebar visibility', () => {
  it('adds Code Animation to Chat for existing sidebar configurations', () => {
    const { result } = sidebarFor(
      { chat: { enabled: true, playground: true } },
      { chat: { enabled: true, playground: true } }
    )

    expect(
      result.current.find((group) => group.id === 'chat')?.items
    ).toContainEqual(
      expect.objectContaining({
        title: 'Code Animation',
        url: '/video-studio',
      })
    )
  })

  it.each([
    [{ chat: { enabled: false } }, undefined],
    [{ chat: { enabled: true, video_studio: false } }, undefined],
    [undefined, { chat: { enabled: true, video_studio: false } }],
  ])('honors Chat and Code Animation settings (%j, %j)', (admin, user) => {
    const { result } = sidebarFor(admin, user)

    expect(result.current.flatMap((group) => group.items)).not.toContainEqual(
      expect.objectContaining({ url: '/video-studio' })
    )
  })
})

describe('security sidebar visibility', () => {
  it('old configurations show Security & Access immediately after Profile and keep API Keys', () => {
    const { result } = sidebarFor(
      { personal: { enabled: true, personal: true, topup: true } },
      { personal: { enabled: true, personal: true } }
    )
    expect(
      result.current
        .find((group) => group.id === 'personal')
        ?.items.map((item) => item.title)
    ).toEqual([
      'Wallet',
      'Invoice applications',
      'Profile',
      'Security & Access',
      'Team management',
      'Referral Program',
      'Lottery Center',
    ])
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.title === 'API Keys')
    ).toBe(true)
  })
  it.each([
    [{ personal: { enabled: true, security: false } }, undefined],
    [{ personal: { enabled: false } }, { personal: { security: true } }],
    [undefined, { personal: { enabled: true, security: false } }],
    [undefined, { personal: { enabled: false } }],
  ])(
    'admin or user disablement hides Security & Access (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)
      expect(
        result.current
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Security & Access')
      ).toBe(false)
    }
  )
  it('users without sidebar configuration permission retain the admin view', () => {
    const { result } = sidebarFor(
      undefined,
      { personal: { security: false } },
      false
    )
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.title === 'Security & Access')
    ).toBe(true)
  })
})

describe('audit log sidebar entry', () => {
  it('admin settings default Audit Logs to visible and preserve its independent toggle when saved', () => {
    const config = parseSidebarModulesAdmin(
      '{"console":{"enabled":true,"log":true}}'
    )
    expect(config.console.audit).toBe(true)
    config.console.audit = false
    const saved = parseSidebarModulesAdmin(serializeSidebarModulesAdmin(config))
    const { result } = sidebarFor(saved)
    const titles = result.current
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Audit Logs')
    expect(titles).toContain('Usage Logs')
  })

  it('legacy configurations show a separate Audit Logs link immediately after Usage Logs', () => {
    const { result } = sidebarFor(
      { console: { enabled: true, log: true } },
      { console: { enabled: true, log: true } }
    )
    const items =
      result.current.find((group) => group.id === 'general')?.items ?? []
    const usageIndex = items.findIndex((item) => item.title === 'Usage Logs')
    expect(items[usageIndex + 1]).toMatchObject({
      title: 'Audit Logs',
      url: '/usage-logs/audit',
    })
    const selected = items.filter((item) =>
      checkIsActive('/usage-logs/audit', item)
    )
    expect(selected.map((item) => item.title)).toEqual(['Audit Logs'])
  })

  it.each([
    [{ console: { enabled: true, audit: false } }, undefined],
    [{ console: { enabled: false } }, { console: { audit: true } }],
    [undefined, { console: { enabled: true, audit: false } }],
    [undefined, { console: { enabled: false } }],
  ])(
    'admin and personal visibility rules can hide Audit Logs (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)
      expect(
        result.current
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Audit Logs')
      ).toBe(false)
    }
  )

  it('hiding Usage Logs does not hide the independently configured Audit Logs entry', () => {
    const { result } = sidebarFor({ console: { enabled: true, log: false } })
    const titles = result.current
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Usage Logs')
    expect(titles).toContain('Audit Logs')
  })
})

describe('invoice page navigation', () => {
  it('offers separate personal and administrator pages', () => {
    const { result } = sidebarFor()
    expect(
      result.current.find((group) => group.id === 'personal')?.items
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ url: '/invoices' })])
    )
    expect(result.current.find((group) => group.id === 'admin')?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: '/invoice-requests', requiredRole: 10 }),
      ])
    )
  })
  it('legacy settings keep invoice menus independent from wallet and orders', () => {
    const { result } = sidebarFor(
      {
        personal: { enabled: true, topup: false },
        admin: { enabled: true, topup_stats: false },
      },
      { personal: { topup: false }, admin: { topup_stats: false } }
    )
    const urls = result.current
      .flatMap((group) => group.items)
      .map((item) => ('url' in item ? item.url : undefined))
    expect(urls).toContain('/invoices')
    expect(urls).toContain('/invoice-requests')
    expect(urls).not.toContain('/wallet')
    expect(urls).not.toContain('/topup-stats')
  })

  it.each([
    [
      { personal: { invoices: false }, admin: { invoice_requests: false } },
      undefined,
    ],
    [
      undefined,
      { personal: { invoices: false }, admin: { invoice_requests: false } },
    ],
    [
      { personal: { invoices: false }, admin: { invoice_requests: false } },
      { personal: { invoices: true }, admin: { invoice_requests: true } },
    ],
    [{ personal: { enabled: false }, admin: { enabled: false } }, undefined],
    [undefined, { personal: { enabled: false }, admin: { enabled: false } }],
  ])(
    'hides invoice menus and shortcuts when either layer disables them (%j, %j)',
    (admin, user) => {
      const { result, visibility } = sidebarFor(admin, user)
      const urls = result.current
        .flatMap((group) => group.items)
        .map((item) => ('url' in item ? item.url : undefined))
      expect(urls).not.toContain('/invoices')
      expect(urls).not.toContain('/invoice-requests')
      expect(visibility.current).toEqual({ invoices: false, management: false })
    }
  )

  it('admin settings save independent invoice switches without hiding wallet or orders', () => {
    const config = parseSidebarModulesAdmin(
      '{"personal":{"topup":true},"admin":{"topup_stats":true}}'
    )
    expect(config.personal.invoices).toBe(true)
    expect(config.admin.invoice_requests).toBe(true)
    config.personal.invoices = false
    config.admin.invoice_requests = false
    const saved = parseSidebarModulesAdmin(serializeSidebarModulesAdmin(config))
    const { result } = sidebarFor(saved)
    const urls = result.current
      .flatMap((group) => group.items)
      .map((item) => ('url' in item ? item.url : undefined))
    expect(urls).not.toContain('/invoices')
    expect(urls).not.toContain('/invoice-requests')
    expect(urls).toContain('/wallet')
    expect(urls).toContain('/topup-stats')
  })
})

describe('model pricing badge', () => {
  function issue(modelName: string, pluginKey: string): ModelPricingIssue {
    return {
      model_name: modelName,
      plugin_key: pluginKey,
      plugin_name: pluginKey,
      reason: 'unconfigured',
    }
  }

  /** Lists the sidebar entries of the current view that carry a badge. */
  function BadgedEntries() {
    const { navGroups } = useSidebarView()
    const entries = navGroups
      .flatMap((group) => group.items)
      .flatMap((item) => [item, ...(item.items ?? [])])
      .filter((item) => item.badge)
    return (
      <ul aria-label='Badged entries'>
        {entries.map((item) => (
          <li key={item.title}>{`${item.title}: ${item.badge}`}</li>
        ))}
      </ul>
    )
  }

  async function renderSidebar(
    path: string,
    role: number,
    issues: () => ModelPricingIssue[]
  ) {
    const get = vi.mocked(api.get).mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/option/model_pricing/issues' ? issues() : [],
      },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)
    client.setQueryData(['status'], { SidebarModulesAdmin: '' })
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role })
    const router = createRouter({
      routeTree: createRootRoute({ component: BadgedEntries }),
      history: createMemoryHistory({ initialEntries: [path] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    return { client, get }
  }

  function badgedEntries() {
    return screen
      .getByRole('list', { name: 'Badged entries' })
      .querySelectorAll('li')
  }

  it('counts each task model once on the System Settings entry of the main sidebar', async () => {
    await renderSidebar('/dashboard/overview', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
      issue('shared-video', 'alpha'),
      issue('shared-video', 'beta'),
    ])

    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(1)
  })

  it('inside System Settings shows the count on Billing & Payment and Model Pricing', async () => {
    await renderSidebar('/system-settings/site', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
    ])

    expect(await screen.findByText('Model Pricing: 1')).toBeInTheDocument()
    expect(screen.getByText('Billing & Payment: 1')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(2)
  })

  it('follows plugin changes and saved prices without a page reload', async () => {
    let issues = [issue('kling-v3', 'kling')]
    const { client } = await renderSidebar(
      '/dashboard/overview',
      ROLE.SUPER_ADMIN,
      () => issues
    )
    await screen.findByText('System Settings: 1')

    // A plugin action refreshes the count it may have changed.
    issues = [issue('kling-v3', 'kling'), issue('vidu-q3', 'vidu')]
    await act(() =>
      client.invalidateQueries({ queryKey: MODEL_PRICING_ISSUES_QUERY_KEY })
    )
    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()

    // Every pricing save runs this invalidation.
    issues = []
    await act(() => invalidateModelPricing(client))
    await waitFor(() => expect(badgedEntries()).toHaveLength(0))
  })

  it('never asks for the count below the super administrator role', async () => {
    const { get } = await renderSidebar(
      '/dashboard/overview',
      ROLE.ADMIN,
      () => [issue('kling-v3', 'kling')]
    )

    expect(
      await screen.findByRole('list', { name: 'Badged entries' })
    ).toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/option/model_pricing/issues')
    expect(badgedEntries()).toHaveLength(0)
  })
})

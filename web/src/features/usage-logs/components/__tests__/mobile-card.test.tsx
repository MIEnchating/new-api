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
  getCoreRowModel,
  useReactTable,
  type VisibilityState,
} from '@tanstack/react-table'
import { act, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'

import { DataTableView, DataTableViewOptions } from '@/components/data-table'
import fr from '@/i18n/locales/fr.json'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { UsageLogsMobileList } from '../usage-logs-mobile-card'
import { UsageLogsProvider, useUsageLogsContext } from '../usage-logs-provider'

const longName = 'enterprise-production-failover-2026-without-any-short-alias'
const log = usageLogSchema.parse({
  id: 1,
  user_id: 2,
  created_at: 1788840000,
  type: 2,
  content: '',
  model_name: longName,
  username: 'production-admin',
  channel: 372,
  channel_name: longName,
  token_name: 'backend-production-token',
  group: 'enterprise-production',
  quota: 123456789,
  use_time: 1.5,
  prompt_tokens: 1200,
  completion_tokens: 800,
  other: JSON.stringify({
    cache_tokens: 300,
    cache_creation_tokens_5m: 200,
    model_ratio: 1,
  }),
})

function Fixture(props: {
  admin?: boolean
  visibility?: VisibilityState
  logs?: UsageLog[]
  loading?: boolean
  desktop?: boolean
}) {
  const columns = useCommonLogsColumns(props.admin ?? true, false)
  const context = useUsageLogsContext()
  const [columnVisibility, setColumnVisibility] = useState(
    props.visibility ?? {}
  )
  const table = useReactTable({
    data: props.logs ?? [log],
    columns,
    getCoreRowModel: getCoreRowModel(),
    state: { columnVisibility },
    onColumnVisibilityChange: setColumnVisibility,
  })
  return (
    <>
      <button type='button' onClick={() => context.setSensitiveVisible(false)}>
        Hide sensitive data
      </button>
      {props.desktop ? (
        <>
          <DataTableViewOptions table={table} />
          <DataTableView table={table} isLoading={props.loading} />
        </>
      ) : (
        <UsageLogsMobileList
          table={table}
          logCategory='common'
          isLoading={props.loading}
        />
      )}
    </>
  )
}

function renderLogs(props: Parameters<typeof Fixture>[0] = {}) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <UsageLogsProvider>
        <Fixture {...props} />
      </UsageLogsProvider>
    </QueryClientProvider>
  )
}

it('shows model mismatch evidence when tapping the mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          response_model: {
            requested_model: longName,
            upstream_model: 'mapped-model',
            returned_model: 'unexpected-model',
          },
        }),
      },
    ],
  })
  await user.click(
    screen.getByRole('button', {
      name: `Model: ${longName}, Response model: unexpected-model`,
    })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(
    within(dialog).getByText('Response model: unexpected-model')
  ).toBeVisible()
  expect(within(dialog).getByText('mapped-model')).toBeVisible()
  expect(within(dialog).getByText('unexpected-model')).toBeVisible()
})

it('opens long channel text on tap and copies the complete value', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderLogs()
  await user.click(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Channel' })
  expect(within(dialog).getByText(`${longName} #372`)).toHaveClass(
    '[overflow-wrap:anywhere]'
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Copy to clipboard' })
  )
  expect(copy).toHaveBeenCalledWith(`${longName} #372`)
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  ).toHaveFocus()
})

it.each([false, true])(
  'copies the full mobile model name with the keyboard without opening details when there is no mapping or difference (response observed: %s)',
  async (observed) => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    renderLogs({
      logs: [
        {
          ...log,
          other: observed
            ? JSON.stringify({
                response_model: {
                  requested_model: longName,
                  upstream_model: longName,
                  returned_model: longName,
                },
              })
            : log.other,
        },
      ],
    })
    const button = screen.getByRole('button', { name: `Model: ${longName}` })
    const modelText = within(button).getByText(longName)
    expect(modelText).toHaveClass(
      'line-clamp-2',
      'leading-5',
      '[overflow-wrap:anywhere]'
    )
    expect(modelText.closest('[data-slot="status-badge"]')).toHaveClass(
      'max-w-full',
      'min-h-6',
      'py-px'
    )
    button.focus()
    await user.keyboard('{Enter}')
    expect(copy).toHaveBeenCalledWith(longName)
    expect(
      screen.queryByRole('dialog', { name: 'Model' })
    ).not.toBeInTheDocument()
  }
)

it('hides sensitive names and disables full-text inspection when privacy is enabled', async () => {
  const user = userEvent.setup()
  renderLogs()
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(screen.queryByText('production-admin')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Channel:/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Token:/ })
  ).not.toBeInTheDocument()
})

it('respects hidden columns and omits admin fields in the self view', () => {
  renderLogs({
    admin: false,
    visibility: { token_name: false, model_name: false },
  })
  expect(
    screen.queryByRole('button', {
      name: /Channel:|User:|Token:|Group:|Model:/,
    })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('enterprise-production')).not.toBeInTheDocument()
})

it('keeps input, output and cache quantities readable without empty metric cells', () => {
  renderLogs()
  expect(screen.getByText('Input')).toBeVisible()
  expect(screen.getByText('Output')).toBeVisible()
  expect(screen.getByText(/300/)).toBeVisible()
  expect(screen.getByText('Cache ↑ 200')).toBeVisible()
})

it('shows the reasoning effort below the model name', () => {
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({ reasoning_effort: 'medium' }),
      },
    ],
  })
  expect(screen.getByText('medium')).toBeVisible()
})

it('shows one throughput value for streaming logs', () => {
  renderLogs({
    logs: [
      {
        ...log,
        is_stream: true,
        use_time: 27,
        completion_tokens: 1269,
        other: JSON.stringify({ frt: 2400 }),
      },
    ],
  })
  expect(screen.getByText('47 t/s')).toHaveClass('text-success')
  expect(screen.getAllByText(/ t\/s$/)).toHaveLength(1)
})

it('keeps stream mode and throughput together in one desktop column', () => {
  renderLogs({
    desktop: true,
    logs: [
      {
        ...log,
        is_stream: true,
        use_time: 27,
        completion_tokens: 1269,
        other: JSON.stringify({ frt: 2400 }),
      },
    ],
  })
  expect(screen.getByRole('columnheader', { name: 'Stream' })).toBeVisible()
  expect(
    screen.queryByRole('columnheader', { name: 'TPS' })
  ).not.toBeInTheDocument()
  expect(screen.getByText('47 t/s')).toHaveClass('text-success')
  expect(screen.getAllByText(/ t\/s$/)).toHaveLength(1)
})

it.each(['desktop', 'mobile'])(
  'puts the localized percentage in its own cache display on %s',
  async (view) => {
    const originalLanguage = i18next.language
    i18next.addResourceBundle('fr', 'translation', fr.translation)
    try {
      renderLogs({
        desktop: view === 'desktop',
        logs: [
          {
            ...log,
            prompt_tokens: 200,
            other: JSON.stringify({
              cache_tokens: 100,
              input_tokens_total: 800,
            }),
          },
        ],
      })
      expect(screen.getByText('Cache↓100')).toBeVisible()
      expect(screen.getByText('12.50%')).toBeVisible()
      await act(() => i18next.changeLanguage('fr'))
      expect(screen.getByText(/^12,50\s%$/)).toBeVisible()
    } finally {
      await act(() => i18next.changeLanguage(originalLanguage))
      i18next.removeResourceBundle('fr', 'translation')
    }
  }
)

it('keeps the cache display on mobile when the token column is hidden', () => {
  renderLogs({ visibility: { prompt_tokens: false } })
  expect(screen.queryByText('Input')).not.toBeInTheDocument()
  expect(screen.getByText('17.65%')).toBeVisible()
})

it('shows cache evidence when a keyboard user opens the popup', async () => {
  const user = userEvent.setup()
  renderLogs({ desktop: true })
  const trigger = screen.getByRole('button', { name: 'Cache' })
  trigger.focus()
  expect(trigger).toHaveFocus()
  await user.keyboard('{Enter}')
  const popup = await screen.findByRole('dialog', { name: 'Cache' })
  expect(within(popup).getByText('Cache Read')).toBeVisible()
  expect(within(popup).getByText('300')).toBeVisible()
  expect(within(popup).getByText('Total Input')).toBeVisible()
  expect(within(popup).getByText('1,700')).toBeVisible()

  await user.keyboard('{Escape}')
  await waitFor(() => {
    expect(
      screen.queryByRole('dialog', { name: 'Cache' })
    ).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})

it('lets desktop users hide the cache column independently of Tokens', async () => {
  const user = userEvent.setup()
  renderLogs({ desktop: true })
  expect(screen.getByRole('columnheader', { name: 'Cache' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'View' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Cache' }))
  expect(
    screen.queryByRole('columnheader', { name: 'Cache' })
  ).not.toBeInTheDocument()
  expect(screen.getByText('Cache↓300')).toBeVisible()
})

it('shows a zero percentage when the log reports zero cached tokens', () => {
  renderLogs({
    desktop: true,
    logs: [{ ...log, other: JSON.stringify({ cache_tokens: 0 }) }],
  })
  expect(screen.getByText('0.00%')).toBeVisible()
})

it('does not add a cache line when the request has no cache tokens', () => {
  renderLogs({
    logs: [{ ...log, other: JSON.stringify({ model_ratio: 1 }) }],
  })
  expect(screen.queryByText(/Cache/)).not.toBeInTheDocument()
})

it('shows the established empty state when no logs exist', () => {
  renderLogs({ logs: [] })
  expect(screen.getByText('No Logs Found')).toBeVisible()
})

it.each([false, true])(
  'keeps timing in the right column for streaming=%s',
  (streaming) => {
    renderLogs({
      logs: [
        {
          ...log,
          is_stream: streaming,
          use_time: 58,
          other: JSON.stringify({ frt: 58000 }),
        },
      ],
    })
    const row = screen
      .getByRole('button', { name: /^Time:/ })
      .closest('[data-slot="log-time-and-timing"]')
    expect(row).toHaveClass('grid', 'grid-cols-2')
    expect(
      screen.getByRole('button', { name: /^Time:/ }).parentElement
    ).toHaveClass('flex-col', 'justify-between')
    expect(
      within(row as HTMLElement)
        .getByText('Duration')
        .closest('.col-start-2')
    ).not.toBeNull()
    if (streaming) {
      expect(within(row as HTMLElement).getByText('First token')).toBeVisible()
    }
  }
)

it('retains the user avatar and model badge in the mobile summary', () => {
  renderLogs()
  expect(screen.getByText('P')).toBeVisible()
  const modelButton = screen.getByRole('button', { name: `Model: ${longName}` })
  expect(modelButton.querySelector('[data-slot="status-badge"]')).not.toBeNull()
})

it('omits unused token and throughput placeholders for async jobs', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true }),
      },
    ],
  })
  expect(screen.getByText('Async')).toBeVisible()
  expect(screen.queryByText('Input')).not.toBeInTheDocument()
  const timing = screen
    .getByRole('button', { name: /^Time:/ })
    .closest('[data-slot="log-time-and-timing"]')
  expect(within(timing as HTMLElement).queryByText('—')).not.toBeInTheDocument()
})

it('labels a task whose result was returned in the response as synchronous', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true, task_sync: true }),
      },
    ],
  })
  expect(screen.getByText('Sync')).toBeVisible()
  expect(screen.queryByText('Async')).not.toBeInTheDocument()
})

it('shows mapped model names in full when inspecting a mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          is_model_mapped: true,
          upstream_model_name:
            'provider-production-mapped-model-with-a-long-name',
        }),
      },
    ],
  })
  await user.click(screen.getByRole('button', { name: `Model: ${longName}` }))
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(within(dialog).getByText('Actual Model')).toBeVisible()
  expect(
    within(dialog).getByText(
      'provider-production-mapped-model-with-a-long-name'
    )
  ).toBeVisible()
})

it('shows loading placeholders without displaying stale log fields', () => {
  renderLogs({ loading: true })
  expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute(
    'aria-busy',
    'true'
  )
  expect(
    screen.queryByRole('button', { name: /^Model:/ })
  ).not.toBeInTheDocument()
})

it('preserves non-API audit fields in the mobile card', () => {
  renderLogs({
    logs: [
      {
        ...log,
        type: 3,
        ip: '192.0.2.10',
        other: JSON.stringify({
          op: { action: 'user.security_verify' },
          login_method: 'password',
          second_factor_method: 'totp',
          admin_info: { auth_method: 'session', payment_method: 'stripe' },
          request_method: 'POST',
          request_route: '/api/user/verify',
          audit_info: { success: false, status: 403 },
        }),
      },
    ],
  })
  for (const [label, value] of [
    ['Operation ID', 'user.security_verify'],
    ['Login Method', 'Password'],
    ['Second-factor method', 'Authenticator code'],
    ['Authentication Method', 'Session'],
    ['Order Payment Method', 'Stripe'],
    ['Request', 'POST /api/user/verify'],
    ['IP Address', '192.0.2.10'],
    ['Result', 'Failed (403)'],
  ]) {
    expect(
      screen.getByText(label, { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent(value)
  }
  expect(
    screen.queryByRole('button', { name: /^Model:/ })
  ).not.toBeInTheDocument()
})

it('labels a no-output upstream failure apart from other errors', () => {
  const errorLog = { ...log, type: 5, quota: 0, content: 'status_code=500' }
  renderLogs({
    logs: [
      { ...errorLog, id: 11 },
      {
        ...errorLog,
        id: 12,
        content: 'status_code=400, Invalid signature',
        other: JSON.stringify({ empty_failure: true }),
      },
    ],
  })
  expect(screen.getAllByText('Error')).toHaveLength(1)
  expect(screen.getAllByText('No-output failure')).toHaveLength(1)
})

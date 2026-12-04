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
import { render, screen, within } from '@testing-library/react'
import i18next from 'i18next'
import { afterEach, beforeAll, describe, expect, test } from 'vitest'

import { DynamicPricingBreakdown } from '@/features/pricing/components/dynamic-pricing-breakdown'

import type { UsageLog } from '../../data/schema'
import type { LogOtherData } from '../../types'
import { DetailsDialog } from '../dialogs/details-dialog'

const i18nKeys = {
  'Log Details': 'Log Details',
  Consume: 'Consume',
  'Billing Details': 'Billing Details',
  'Billing Mode': 'Billing Mode',
  'Per-token': 'Per-token',
  'Dynamic Pricing': 'Dynamic Pricing',
  'Matched Tier': 'Matched Tier',
  'Group Ratio': 'Group Ratio',
  'Total Cost': 'Total Cost',
  'Usage parameters': 'Usage parameters',
}

function makeLog(other: LogOtherData): UsageLog {
  return {
    id: 1,
    user_id: 1,
    created_at: 1,
    type: 2,
    content: '',
    username: 'user',
    token_name: 'token',
    model_name: 'wan2.5-i2v-preview',
    actual_response_model: '',
    quota: 5000,
    prompt_tokens: 0,
    completion_tokens: 0,
    use_time: 0,
    is_stream: false,
    channel: 1,
    channel_name: '',
    token_id: 1,
    group: 'default',
    ip: '',
    other: JSON.stringify(other),
    request_id: 'req-1',
    upstream_request_id: '',
  }
}

function renderDetails(
  other: LogOtherData,
  promptTokens = 0,
  options: { isAdmin?: boolean; actualResponseModel?: string } = {}
): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const freshAt = Date.now() + 60_000
  queryClient.setQueryData(['status'], {}, { updatedAt: freshAt })
  queryClient.setQueryData(
    ['pricing'],
    { data: [], vendors: [] },
    { updatedAt: freshAt }
  )

  render(
    <QueryClientProvider client={queryClient}>
      <DetailsDialog
        log={{
          ...makeLog(other),
          prompt_tokens: promptTokens,
          actual_response_model: options.actualResponseModel || '',
        }}
        isAdmin={options.isAdmin ?? false}
        isRoot={false}
        open
        onOpenChange={() => undefined}
      />
    </QueryClientProvider>
  )
  return queryClient
}

function rowValue(label: string): string | null {
  return screen.getByText(label).nextElementSibling?.textContent ?? null
}

test.each([true, false])(
  'legacy response model remains visible only to administrators: %s',
  (isAdmin) => {
    const queryClient = renderDetails({}, 0, {
      isAdmin,
      actualResponseModel: 'legacy-returned-model',
    })
    if (isAdmin) {
      expect(screen.getByText('legacy-returned-model')).toBeVisible()
    } else {
      expect(
        screen.queryByText('legacy-returned-model')
      ).not.toBeInTheDocument()
    }
    queryClient.clear()
  }
)

test('shows the recorded request and response models in log details', () => {
  const queryClient = renderDetails({
    response_model: {
      requested_model: 'requested-model',
      upstream_model: 'mapped-model',
      returned_model: 'unexpected-model',
    },
  })
  expect(screen.getByText('Response model: unexpected-model')).toBeVisible()
  expect(rowValue('Request Model')).toBe('requested-model')
  expect(rowValue('Upstream Model')).toBe('mapped-model')
  expect(screen.getByText('unexpected-model')).toBeVisible()
  queryClient.clear()
})

test('splits OpenAI cache writes into 30-minute and 12-hour rows with their prices', () => {
  const queryClient = renderDetails(
    {
      model_ratio: 5,
      completion_ratio: 4,
      group_ratio: 1,
      cache_tokens: 2000,
      cache_ratio: 0.1,
      cache_creation_tokens: 1500,
      cache_creation_ratio: 1.25,
      cache_creation_tokens_12h: 1000,
      cache_creation_ratio_12h: 2.5,
    },
    4000
  )
  expect(screen.getByText('500').previousElementSibling).toHaveTextContent(
    'Cache Write (30m)'
  )
  expect(screen.getByText('1,000').previousElementSibling).toHaveTextContent(
    'Cache Write (12h)'
  )
  expect(screen.queryByText('Cache Write')).toBeNull()
  expect(screen.getByText('$12.5/M').previousElementSibling).toHaveTextContent(
    'Cache Write (30m)'
  )
  expect(screen.getByText('$25/M').previousElementSibling).toHaveTextContent(
    'Cache Write (12h)'
  )
  queryClient.clear()
})

test('keeps one cache write row and no cache prices for OpenAI logs without 12-hour writes', () => {
  const queryClient = renderDetails(
    {
      model_ratio: 5,
      completion_ratio: 4,
      group_ratio: 1,
      cache_tokens: 2000,
      cache_ratio: 0.1,
      cache_creation_tokens: 1500,
      cache_creation_ratio: 1.25,
    },
    4000
  )
  expect(rowValue('Cache Write')).toBe('1,500')
  expect(screen.queryByText('Cache Write (30m)')).toBeNull()
  expect(screen.queryByText('Cache Creation (30m)')).toBeNull()
  expect(screen.queryByText('Cache Creation')).toBeNull()
  queryClient.clear()
})

test('shows the cache percentage beside its count when all Claude input was cached', () => {
  const queryClient = renderDetails({
    usage_semantic: 'anthropic',
    cache_tokens: 2000,
  })
  expect(rowValue('Cache')).toBe('2,000 (100%)')
  queryClient.clear()
})

test('shows matching GPT cache duration labels in billing details and the tier table', () => {
  const queryClient = renderDetails(
    {
      billing_mode: 'tiered_expr',
      expr_b64: btoa(
        'tier("base", p * 4 + c * 20 + cr * 0.4 + cc * 5 + cc12h * 10)'
      ),
      matched_tier: 'base',
      cache_tokens: 1418,
      cache_creation_tokens: 2133,
      billing_tokens: { p: 3, c: 972, cr: 1418, cc: 2133, cc12h: 0 },
      group_ratio: 1,
    },
    3554
  )
  expect(
    screen.getByRole('columnheader', { name: 'Cache Write (30m)' })
  ).toBeVisible()
  expect(
    screen.getByRole('columnheader', { name: 'Cache Write (12h)' })
  ).toBeVisible()
  expect(screen.getByText('$5/M').previousElementSibling).toHaveTextContent(
    'Cache Write (30m)'
  )
  expect(screen.getByText('$10/M').previousElementSibling).toHaveTextContent(
    'Cache Write (12h)'
  )
  const billable = within(
    screen.getByRole('group', { name: 'Billable token breakdown' })
  )
  expect(
    billable.getByText('Cache Write (30m)').nextElementSibling
  ).toHaveTextContent('2,133')
  expect(billable.queryByText('Cache Write')).not.toBeInTheDocument()
  queryClient.clear()
})

test('shows explicitly free cache writes as zero in the tier table', () => {
  const queryClient = renderDetails(
    {
      billing_mode: 'tiered_expr',
      expr_b64: btoa('tier("base", p * 4 + c * 20 + cc * 0 + cc12h * 0)'),
      matched_tier: 'base',
      cache_creation_tokens: 100,
    },
    200
  )
  const table = within(screen.getByRole('table'))
  expect(
    table.getByRole('columnheader', { name: 'Cache Write (30m)' })
  ).toBeVisible()
  expect(
    table.getByRole('columnheader', { name: 'Cache Write (12h)' })
  ).toBeVisible()
  expect(table.getAllByRole('cell').slice(-2)).toEqual([
    expect.objectContaining({ textContent: '$0.0000' }),
    expect.objectContaining({ textContent: '$0.0000' }),
  ])
  queryClient.clear()
})

describe('usage facts billing details', () => {
  test('shows the settled image count and a per-image price', () => {
    const queryClient = renderDetails({
      billing_mode: 'tiered_expr',
      expr_b64: btoa('tier("image", fixed(0.04)) * image_count'),
      billing_unit: 'request',
      fixed_price: 0.04,
      image_count: 2,
      matched_tier: 'image',
    })
    expect(
      screen.getByText('Billable image count').parentElement
    ).toHaveTextContent('2')
    expect(screen.getAllByText(/\/image/).length).toBeGreaterThan(0)
    queryClient.clear()
  })
  const queryClients: QueryClient[] = []

  test('shows actual billable image and cache tokens while retaining the aggregate cache count', () => {
    queryClients.push(
      renderDetails(
        {
          billing_mode: 'tiered_expr',
          expr_b64: btoa(
            'tier("standard", p * 5 + cr * 1.25 + img * 8 + img_cr * 2 + c * 30)'
          ),
          matched_tier: 'standard',
          cache_tokens: 300,
          image_cache_tokens: 200,
          billing_tokens: { p: 300, cr: 100, img: 400, img_cr: 200, c: 100 },
        },
        1000
      )
    )
    const billable = within(
      screen.getByRole('group', { name: 'Billable token breakdown' })
    )
    expect(
      billable.getByText('Image Cache').nextElementSibling
    ).toHaveTextContent('200')
    expect(
      billable.getByText('Cache Read').nextElementSibling
    ).toHaveTextContent('100')
    expect(billable.getByText('Image In').nextElementSibling).toHaveTextContent(
      '400'
    )
    expect(
      screen.getByText('Input Tokens').nextElementSibling
    ).toHaveTextContent('1,000')
    expect(rowValue('Cache')).toBe('300 (30%)')
  })

  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', i18nKeys)
  })

  afterEach(() => {
    for (const queryClient of queryClients) {
      queryClient.clear()
    }
    queryClients.length = 0
  })

  test('renders one raw-key row per usage fact before total cost', () => {
    const expression = 'tier("720P", u("seconds") * 5)'
    queryClients.push(
      renderDetails({
        group_ratio: 1,
        billing_mode: 'tiered_expr',
        expr_b64: Buffer.from(expression, 'utf8').toString('base64'),
        matched_tier: '720P',
        usage_facts: {
          resolution: '720P',
          seconds: 5,
        },
      })
    )

    expect(screen.getByText('Usage parameters')).toBeInTheDocument()
    expect(rowValue('resolution')).toBe('720P')
    expect(rowValue('seconds')).toBe('5')
    expect(rowValue('Billing Mode')).toBe('Dynamic Pricing')
    expect(rowValue('Matched Tier')).toBe('720P')

    const usageHeader = screen.getByText('Usage parameters')
    const totalCost = screen.getByText('Total Cost')
    expect(
      usageHeader.compareDocumentPosition(totalCost) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  test('does not render usage parameter rows when usage_facts is absent', () => {
    queryClients.push(
      renderDetails({
        group_ratio: 1,
      })
    )

    expect(screen.queryByText('Usage parameters')).toBeNull()
    expect(screen.queryByText('resolution')).toBeNull()
    expect(screen.queryByText('seconds')).toBeNull()
    expect(screen.getByText('Total Cost')).toBeInTheDocument()
  })

  test('does not render usage parameter rows when usage_facts is empty', () => {
    queryClients.push(
      renderDetails({
        group_ratio: 1,
        usage_facts: {},
      })
    )

    expect(screen.queryByText('Usage parameters')).toBeNull()
    expect(screen.queryByText('resolution')).toBeNull()
    expect(screen.queryByText('seconds')).toBeNull()
    expect(screen.getByText('Total Cost')).toBeInTheDocument()
  })
})

test('shows the captured fixed upstream tier in expression billing details', () => {
  const queryClient = renderDetails({
    billing_mode: 'tiered_expr',
    billing_service_tier: 'ultrafast',
    expr_b64: btoa(
      'tier("base", p * 2) * (channel("service_tier") == "ultrafast" ? 3 : 1)'
    ),
    matched_tier: 'base',
    group_ratio: 1,
    request_rules: [
      {
        cond: 'channel("service_tier") == "ultrafast"',
        multiplier: 3,
        matched: true,
      },
    ],
  })
  expect(rowValue('Fixed billing service tier')).toBe('ultrafast')
  queryClient.clear()
})

test.each([
  { matched: true, status: '6x · Matched', applied: '6x' },
  {
    matched: false,
    status: '6x · Not matched · Not applied',
    applied: 'None',
  },
  {
    matched: undefined,
    status: '6x · No match record · Cannot confirm',
    applied: null,
  },
])('log rule with matched=$matched shows its actual status', (scenario) => {
  const condition = 'param("service_tier") == "ultrafast"'
  const queryClient = renderDetails({
    billing_mode: 'tiered_expr',
    expr_b64: btoa(`tier("base", p * 2) * (${condition} ? 6 : 1)`),
    matched_tier: 'base',
    request_rules:
      scenario.matched === undefined
        ? undefined
        : [{ cond: condition, multiplier: 6, matched: scenario.matched }],
  })

  const status = screen.getByText(scenario.status)
  expect(status).toBeVisible()
  expect(status).toHaveClass('h-auto', 'whitespace-normal')
  expect(status.closest('li')).toHaveClass('flex-wrap')
  if (scenario.matched === false) {
    expect(status).toHaveClass('text-muted-foreground')
  }
  if (scenario.applied === null) {
    expect(screen.queryByText('Applied conditional multipliers')).toBeNull()
    expect(screen.queryByText(/Not matched/)).toBeNull()
  } else {
    expect(rowValue('Applied conditional multipliers')).toBe(scenario.applied)
  }
  queryClient.clear()
})

test('billing details list only applied factors and preserve repeated multipliers', () => {
  const queryClient = renderDetails({
    billing_mode: 'tiered_expr',
    expr_b64: btoa('tier("base", p * 2)'),
    matched_tier: 'base',
    request_rules: [
      { cond: 'param("a") == "yes"', multiplier: 6, matched: true },
      { cond: 'param("b") == "yes"', multiplier: 3, matched: false },
      { cond: 'param("c") == "yes"', multiplier: 6, matched: true },
    ],
  })
  expect(rowValue('Applied conditional multipliers')).toBe('6x × 6x')
  expect(screen.getByText('3x · Not matched · Not applied')).toBeVisible()
  queryClient.clear()
})

test('an empty recorded rule list does not fall back to configured multipliers', () => {
  const queryClient = renderDetails({
    billing_mode: 'tiered_expr',
    expr_b64: btoa(
      'tier("base", p * 2) * (param("service_tier") == "ultrafast" ? 6 : 1)'
    ),
    matched_tier: 'base',
    request_rules: [],
  })
  expect(rowValue('Applied conditional multipliers')).toBe('None')
  expect(screen.queryByText('Conditional multipliers')).toBeNull()
  expect(screen.queryByText(/6x/)).toBeNull()
  queryClient.clear()
})

test('legacy log rules with compound conditions have unknown match status', () => {
  const queryClient = renderDetails({
    billing_mode: 'tiered_expr',
    expr_b64: btoa(
      'tier("base", p * 2) * ((param("service_tier") == "ultrafast" || header("X-Fast") == "yes") ? 6 : 1)'
    ),
    matched_tier: 'base',
  })
  expect(
    screen.getByText('6x · No match record · Cannot confirm')
  ).toBeVisible()
  queryClient.clear()
})

test('pricing rules without log context show configured factors without a match verdict', () => {
  render(
    <DynamicPricingBreakdown billingExpr='tier("base", p * 2) * (param("service_tier") == "ultrafast" ? 6 : 1)' />
  )
  expect(screen.getByText('6x')).toBeVisible()
  expect(screen.queryByText(/Cannot confirm|Not applied|Matched/)).toBeNull()
})

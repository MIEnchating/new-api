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
import assert from 'node:assert/strict'

import { describe, expect, test } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import type { LogOtherData } from '../types'
import {
  formatCacheRate,
  getAuditParamEntries,
  getCacheUsage,
  getLoginMethodLabel,
  getOptionKeyLabel,
  getSecondFactorMethodLabel,
  getThroughputMetrics,
  getUpstreamRequestIds,
  humanizeAuditIdentifier,
  isDuplicateLogDiagnosticMessage,
  renderAuditContent,
  uniqueLogDiagnosticMessages,
} from './format'

describe('usage log cache rate', () => {
  const tokenCases: Array<
    [string, number, LogOtherData | null, number | null]
  > = [
    [
      'input already includes cache',
      800,
      { cache_tokens: 200, cache_creation_tokens: 500 },
      0.25,
    ],
    [
      'normalized input total is recorded',
      200,
      {
        input_tokens_total: 800,
        cache_tokens: 400,
        usage_semantic: 'anthropic',
      },
      0.5,
    ],
    [
      'Claude records separate cache reads and writes',
      200,
      {
        claude: true,
        cache_tokens: 200,
        cache_write_tokens: 100,
        cache_creation_tokens: 100,
      },
      0.4,
    ],
    [
      'legacy Claude-derived log has split cache writes',
      200,
      {
        cache_tokens: 200,
        cache_creation_tokens: 100,
        cache_creation_tokens_5m: 60,
        cache_creation_tokens_1h: 40,
      },
      0.4,
    ],
    ['input was uncached', 200, { cache_tokens: 0 }, 0],
    ['input usage is missing', 0, {}, null],
    ['cache metadata is missing', 200, null, null],
    ['cache reads exceed total input', 200, { cache_tokens: 300 }, null],
  ]

  test.each(tokenCases)(
    'calculates the cache ratio when %s',
    (_name, input, other, expected) => {
      expect(getCacheUsage(input, other)?.ratio ?? null).toBe(expected)
    }
  )

  test.each([
    ['en', '12.50%'],
    ['zhCN', '12.50%'],
    ['zhTW', '12.50%'],
    ['fr', '12,50\u00a0%'],
    ['ja', '12.50%'],
    ['ru', '12,50\u00a0%'],
    ['vi', '12,50%'],
    [
      'invalid locale',
      new Intl.NumberFormat(undefined, {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(0.125),
    ],
  ])('formats a fractional percentage for %s', (language, expected) => {
    expect(formatCacheRate(0.125, toIntlLocale(language), 2)).toBe(expected)
  })
})

describe('usage log throughput', () => {
  test('calculates end-to-end and model-generation rates from timing data', () => {
    expect(getThroughputMetrics(1269, 27, 2400)).toEqual({
      endToEnd: 47,
      modelGeneration: 1269 / 24.6,
    })
  })

  test('does not report model-generation rate when first-token timing is unavailable', () => {
    expect(getThroughputMetrics(19, 2)).toEqual({
      endToEnd: 9.5,
      modelGeneration: null,
    })
  })
})

const t = (key: string, opts: Record<string, unknown> = {}) =>
  key.replaceAll(/\{\{(\w+)\}\}/g, (match, name: string) =>
    opts[name] == null ? match : String(opts[name])
  )

function operation(
  action: string,
  params: NonNullable<NonNullable<LogOtherData['op']>['params']> = {}
): LogOtherData {
  return { op: { action, params } }
}

describe('usage log audit formatting', () => {
  test('renders every manually recorded audit action with a readable template', () => {
    const cases: Array<[string, LogOtherData]> = [
      [
        'Updated cache hit-rate baseline to 75%',
        operation('cache_hit_rate_baseline.update', { baseline: 75 }),
      ],
      [
        'Updated cache monitoring groups: alpha, beta',
        operation('cache_monitor_groups.update', {
          all_groups: false,
          group_count: 2,
          display_groups: ['alpha', 'beta'],
        }),
      ],
      [
        'Restored route availability for channel (ID: 9) in groups alpha, beta',
        operation('channel.route_cooldown_clear', {
          id: 9,
          groups: ['alpha', 'beta'],
        }),
      ],
      [
        'Updated channel 9 status to Disabled',
        operation('channel.status_update', { id: 9, status: 2 }),
      ],
      [
        'Updated 3 of 4 channels to Enabled',
        operation('channel.status_update_batch', {
          count: 3,
          total: 4,
          status: 1,
        }),
      ],
      [
        'Started upstream model detection task task-1',
        operation('channel.upstream_detect_all', { task_id: 'task-1' }),
      ],
      [
        'Reset 5 subscriptions for plan Pro',
        operation('subscription.plan_reset', {
          reset_count: 5,
          plan_title: 'Pro',
        }),
      ],
      [
        'Reset 1 subscriptions for user 42 on plan Pro',
        operation('subscription.user_plan_reset', {
          reset_count: 1,
          target_user_id: 42,
          plan_title: 'Pro',
        }),
      ],
    ]

    for (const [expected, other] of cases) {
      assert.equal(renderAuditContent(other, t), expected)
    }
  })

  test('uses friendly labels for login methods, second factors, and option keys', () => {
    assert.equal(getLoginMethodLabel('password', t), 'Password')
    assert.equal(getLoginMethodLabel('2fa', t), 'Two-factor authentication')
    assert.equal(getLoginMethodLabel('oauth:github', t), 'OAuth (github)')
    assert.equal(getSecondFactorMethodLabel('backup_code', t), 'Backup code')
    assert.equal(
      getOptionKeyLabel('ChannelRouteCooldownEnabled', t),
      'Channel routing'
    )
    assert.equal(getOptionKeyLabel('theme.frontend', t), 'Frontend Theme')
  })

  test('keeps unknown actions readable and exposes their structured params', () => {
    const other = operation('future_feature.rollout_started', {
      all_groups: true,
      groups: ['alpha', 'beta'],
      changed: false,
    })

    assert.equal(
      renderAuditContent(other, t),
      'Performed operation Future feature rollout started'
    )
    assert.equal(
      humanizeAuditIdentifier('future_feature.rollout_started'),
      'Future feature rollout started'
    )
    assert.deepEqual(getAuditParamEntries(other, t), [
      { key: 'all_groups', label: 'All groups', value: 'Yes' },
      { key: 'groups', label: 'Groups', value: 'alpha, beta' },
      { key: 'changed', label: 'Changed', value: 'No' },
    ])
  })
})

describe('usage log diagnostic formatting', () => {
  test('keeps upstream request IDs ordered and deduplicated', () => {
    assert.deepEqual(
      getUpstreamRequestIds(
        [' upstream-1 ', 'upstream-2', 'upstream-1'],
        'upstream-2'
      ),
      ['upstream-1', 'upstream-2']
    )
    assert.deepEqual(getUpstreamRequestIds(undefined, 'legacy-upstream'), [
      'legacy-upstream',
    ])
    assert.deepEqual(
      getUpstreamRequestIds(
        ['upstream-request-id'],
        'local-request-id',
        'local-request-id'
      ),
      ['upstream-request-id']
    )
    assert.deepEqual(
      getUpstreamRequestIds(
        ['local-request-id', 'upstream-request-id'],
        'local-request-id',
        'local-request-id'
      ),
      ['upstream-request-id']
    )
  })

  test('matches the same error with and without a status-code prefix', () => {
    assert.equal(
      isDuplicateLogDiagnosticMessage(
        'quota exhausted on AmazonQ',
        'status_code=500, quota exhausted on AmazonQ'
      ),
      true
    )
  })

  test('ignores an upstream request ID suffix when comparing errors', () => {
    assert.equal(
      isDuplicateLogDiagnosticMessage(
        'status_code=403, 用户额度不足, 剩余额度: ¥0.000000 (request id: 202607181326491410859398268d9d69m06ojET)',
        'status_code=403, 用户额度不足, 剩余额度: ¥0.000000'
      ),
      true
    )
  })

  test('removes multiple trailing request ID variants when comparing errors', () => {
    assert.equal(
      isDuplicateLogDiagnosticMessage(
        'status_code=500, upstream failed (request id: upstream-123) (request_id: proxy-456) (request-id: local-789)',
        'upstream failed'
      ),
      true
    )
  })

  test('keeps distinct stream errors and removes repeated messages', () => {
    assert.deepEqual(
      uniqueLogDiagnosticMessages(
        [
          'quota exhausted on AmazonQ',
          'status_code=500, quota exhausted on AmazonQ',
          'scanner stopped unexpectedly',
          'scanner stopped unexpectedly',
        ],
        'status_code=500, quota exhausted on AmazonQ'
      ),
      ['scanner stopped unexpectedly']
    )
  })
})

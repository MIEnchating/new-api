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
import { describe, expect, test } from 'vitest'

import { buildMagpieURL, getMagpieBalance, getMagpieEndpoint } from '../magpie'

describe('Magpie provider import', () => {
  test.each([
    ['openai_chat', 'chat', 'https://relay.example.com/gateway/v1'],
    ['openai_responses', 'responses', 'https://relay.example.com/gateway/v1'],
    ['anthropic', 'anthropic', 'https://relay.example.com/gateway'],
    ['gemini_native', 'gemini', 'https://relay.example.com/gateway/v1beta'],
  ] as const)(
    'imports %s with its native endpoint parameter',
    (format, field, endpoint) => {
      expect(
        getMagpieEndpoint('https://relay.example.com/gateway/v1/', format)
      ).toBe(endpoint)
      const url = new URL(
        buildMagpieURL({
          apiFormat: format,
          endpoint: 'https://relay.example.com/gateway/v1/',
          serverAddress: 'https://console.example.com/',
          name: '云棉 Magpie',
          apiKey: 'sk-test+key&value=中文',
          models: [' gpt-6.2-sol ', 'gpt-image-2', 'gpt-6.2-sol', ''],
          balance: getMagpieBalance(
            endpoint,
            'https://relay.example.com/gateway/v1',
            { key: '令牌额度', used: '已使用', total: '总计' }
          ),
          iconUrl: '/logo.png',
        })
      )
      expect(url.protocol).toBe('magpie:')
      expect(url.hostname).toBe('import')
      expect(url.searchParams.get(field)).toBe(endpoint)
      expect(url.searchParams.get('name')).toBe('云棉 Magpie')
      expect(url.searchParams.get('id')).toContain('new-api-')
      expect(url.searchParams.get('key')).toBe('sk-test+key&value=中文')
      expect(url.searchParams.get('models')).toBe('gpt-6.2-sol,gpt-image-2')
      expect(url.searchParams.get('balance')).toBe(
        'https://relay.example.com/gateway/api/usage/token/'
      )
      expect(url.searchParams.get('balance_path')).toBe(
        '令牌额度:$data.total_available/data.quota_per_unit;已使用:$data.total_used/data.quota_per_unit;总计:$data.total_granted/data.quota_per_unit'
      )
      expect(url.searchParams.get('website')).toBe(
        'https://console.example.com'
      )
      expect(url.searchParams.get('icon')).toBe(
        'https://console.example.com/logo.png'
      )
      expect(url.searchParams.has('config')).toBe(false)
      expect(url.searchParams.has('apiKey')).toBe(false)
    }
  )

  test('allows a separate query path but not a different HTTPS port in an import link', () => {
    const labels = {
      account: 'Account',
      key: 'Key',
      used: 'Used',
      total: 'Total',
    }
    const endpoint = 'https://relay.example.com:8443/gateway/v1'
    expect(
      getMagpieBalance(
        endpoint,
        'https://relay.example.com:8443/console',
        labels
      )
    ).toMatchObject({
      url: 'https://relay.example.com:8443/console/api/usage/token/',
      manual: false,
    })
    expect(
      getMagpieBalance(endpoint, 'https://relay.example.com', labels)
    ).toMatchObject({
      url: 'https://relay.example.com/api/usage/token/',
      manual: true,
    })
  })

  test('fits both account and key usage from a standard gateway in the import byte limit', () => {
    const endpoint = 'https://example.com/v1'
    const balance = getMagpieBalance(
      endpoint,
      endpoint,
      {
        account: '账户余额',
        key: '令牌额度',
        used: '已使用',
        total: '总计',
      },
      1000000
    )
    expect(balance?.manual).toBe(false)
    expect(balance?.path).toBe(
      '账户余额:$data.account.total_available/1000000;已使用:$data.user_quota.total_used/1000000;令牌额度:$data.total_available/1000000;已使用:$data.total_used/1000000'
    )
    expect(new TextEncoder().encode(balance?.path).length).toBeLessThanOrEqual(
      200
    )
    expect(balance?.fullPath).toContain(
      'data.total_granted/data.quota_per_unit'
    )
  })

  test('leaves model discovery to Magpie and omits unsafe logos', () => {
    const url = new URL(
      buildMagpieURL({
        apiFormat: 'openai_responses',
        endpoint: 'https://relay.example.com/v1',
        serverAddress: 'https://console.example.com',
        name: '云棉',
        apiKey: 'sk-test',
        models: [],
        balance: null,
        iconUrl: 'https://user:password@example.com/logo.png',
      })
    )
    expect(url.searchParams.has('models')).toBe(false)
    expect(url.searchParams.has('icon')).toBe(false)
    expect(url.searchParams.has('balance')).toBe(false)
    expect(url.searchParams.has('balance_path')).toBe(false)
    expect(url.searchParams.get('id')).not.toBe('magpie')
  })

  test('keeps an HTTP local provider importable without an invalid balance query', () => {
    const url = new URL(
      buildMagpieURL({
        apiFormat: 'openai_responses',
        endpoint: 'http://localhost:3000/v1',
        serverAddress: 'https://console.example.com',
        name: 'Example',
        apiKey: 'sk-test',
        models: [],
        balance: getMagpieBalance(
          'http://localhost:3000/v1',
          'http://localhost:3000',
          { key: 'Key', used: 'Used', total: 'Total' }
        ),
      })
    )
    expect(url.searchParams.get('responses')).toBe('http://localhost:3000/v1')
    expect(url.searchParams.has('balance')).toBe(false)
    expect(url.searchParams.has('balance_path')).toBe(false)
  })

  test.each([
    'http://example.com/logo.png',
    'https://example.com/logo.png#image',
    'https://localhost/logo.png',
    'https://relay.local/logo.png',
    'https://127.0.0.1/logo.png',
    'https://10.0.0.1/logo.png',
    'https://172.16.0.1/logo.png',
    'https://192.168.1.1/logo.png',
    'https://[::1]/logo.png',
    'https://[fd00::1]/logo.png',
  ])('omits a logo rejected by the Magpie import protocol: %s', (iconUrl) => {
    const url = new URL(
      buildMagpieURL({
        apiFormat: 'openai_responses',
        endpoint: 'https://relay.example.com',
        serverAddress: 'https://console.example.com',
        name: 'Example',
        apiKey: 'sk-test',
        models: [],
        balance: null,
        iconUrl,
      })
    )
    expect(url.searchParams.has('icon')).toBe(false)
    expect(url.searchParams.get('responses')).toBe(
      'https://relay.example.com/v1'
    )
  })
})

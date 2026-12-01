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

import { describe, test } from 'vitest'

import { getStatusConfig, isLatestBillingRequest } from './billing.ts'

describe('billing request ordering', () => {
  test('accepts only the latest request sequence', () => {
    assert.equal(isLatestBillingRequest(2, 2), true)
    assert.equal(isLatestBillingRequest(1, 2), false)
    assert.equal(isLatestBillingRequest(3, 2), false)
  })
})

test('distinguishes confirmed refunds awaiting local settlement from unconfirmed refunds', () => {
  assert.equal(
    getStatusConfig('refund_confirmed').label,
    'Refund confirmed, quota adjustment pending'
  )
  assert.equal(getStatusConfig('refund_pending').label, 'Refund pending')
  assert.equal(getStatusConfig('refunded').label, 'Refunded')
})

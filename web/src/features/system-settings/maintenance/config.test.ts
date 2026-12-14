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

import { parseSidebarModulesAdmin } from './config'

describe('sidebar module configuration', () => {
  test('adds order management to legacy admin configurations', () => {
    const config = parseSidebarModulesAdmin(
      JSON.stringify({ admin: { enabled: true, channel: false } })
    )

    assert.equal(config.admin?.channel, false)
    assert.equal(config.admin?.topup_stats, true)
  })

  test('adds Code Animation to existing chat sidebar configurations', () => {
    const config = parseSidebarModulesAdmin(
      JSON.stringify({ chat: { enabled: true, playground: false } })
    )

    assert.equal(config.chat?.playground, false)
    assert.equal(config.chat?.video_studio, true)
  })

  test('preserves an explicit Code Animation sidebar override', () => {
    const config = parseSidebarModulesAdmin(
      JSON.stringify({ chat: { enabled: true, video_studio: false } })
    )

    assert.equal(config.chat?.video_studio, false)
  })

  test('preserves an explicit order management override', () => {
    const config = parseSidebarModulesAdmin(
      JSON.stringify({ admin: { enabled: true, topup_stats: false } })
    )

    assert.equal(config.admin?.topup_stats, false)
  })
})

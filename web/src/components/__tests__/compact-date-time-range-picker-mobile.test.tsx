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
// @vitest-environment happy-dom
import assert from 'node:assert/strict'

import { Window } from 'happy-dom'
import { afterAll, describe, test } from 'vitest'

const domWindow = new Window()
for (const key of [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLButtonElement',
  'SVGElement',
  'Node',
  'Element',
  'Event',
  'PointerEvent',
  'CustomEvent',
  'MutationObserver',
  'ResizeObserver',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: domWindow[key],
  })
}

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { CompactDateTimeRangePicker } =
  await import('../compact-date-time-range-picker')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

const reactTestGlobals = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactTestGlobals.IS_REACT_ACT_ENVIRONMENT = true

describe('compact date-time range picker mobile layout', () => {
  afterAll(() => domWindow.close())

  test('places quick ranges inside the responsive time panel', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)

    await act(async () =>
      root.render(
        <I18nextProvider i18n={i18n}>
          <CompactDateTimeRangePicker
            start={new Date(2026, 7, 6, 0, 0)}
            end={new Date(2026, 7, 6, 23, 59)}
            onChange={() => {}}
          />
        </I18nextProvider>
      )
    )

    const trigger = container.querySelector<HTMLButtonElement>('button')
    assert.ok(trigger)
    assert.equal(trigger.classList.contains('h-8'), true)
    assert.equal(trigger.classList.contains('h-9'), false)
    await act(async () => trigger.click())
    await act(async () => {
      await Promise.resolve()
    })

    const timeGrid = document.querySelector<HTMLElement>(
      '[data-mobile-time-grid]'
    )
    const presetGrid = document.querySelector<HTMLElement>(
      '[data-mobile-preset-grid]'
    )
    const timePanel = document.querySelector<HTMLElement>(
      '[data-slot="date-time-range-time-panel"]'
    )
    assert.ok(timeGrid)
    assert.ok(presetGrid)
    assert.ok(timePanel)
    assert.equal(timePanel.contains(presetGrid), true)
    assert.equal(timeGrid.classList.contains('grid-cols-2'), true)
    assert.equal(timeGrid.classList.contains('sm:block'), true)
    assert.equal(presetGrid.classList.contains('grid-cols-3'), true)
    assert.equal(presetGrid.classList.contains('sm:grid-cols-2'), true)

    await act(async () => root.unmount())
    container.remove()
  })
})

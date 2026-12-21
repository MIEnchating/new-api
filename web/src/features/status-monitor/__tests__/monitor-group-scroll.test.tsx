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
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { Tabs } from '@/components/ui/tabs'

import { MonitorGroupList, MonitorGroupTab } from '../monitor-group-tab'

let contentWidth = 900
let viewportWidth = 400
let notifyResize: () => void

function GroupTabs(props: { groups?: string[] }) {
  const listRef = useRef<HTMLDivElement>(null)
  return (
    <Tabs defaultValue='All'>
      <MonitorGroupList listRef={listRef}>
        {(props.groups ?? ['All', 'Standard', 'Premium']).map((group) => (
          <MonitorGroupTab
            key={group}
            value={group}
            label={group}
            count='20'
            accessibleLabel={group}
          />
        ))}
      </MonitorGroupList>
    </Tabs>
  )
}

beforeEach(() => {
  contentWidth = 900
  viewportWidth = 400
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    () => viewportWidth
  )
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.getAttribute('role') === 'tablist' ? contentWidth : 0
    }
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
      }
      observe(target: Element) {
        if (target.querySelector('[role="tablist"]')) {
          notifyResize = this.callback
        }
      }
      unobserve() {}
      disconnect() {}
    }
  )
})

afterEach(() => vi.unstubAllGlobals())

it('shows scroll controls for overflowing groups and disables each direction at its boundary', async () => {
  render(<GroupTabs />)
  const list = screen.getByRole('tablist', { name: 'Group' })
  const previous = screen.getByRole('button', { name: 'Scroll groups left' })
  const next = screen.getByRole('button', { name: 'Scroll groups right' })
  expect(previous).toBeVisible()
  expect(previous).toBeDisabled()
  expect(next).toBeVisible()
  expect(next).toBeEnabled()

  const scrollBy = vi.fn((options: ScrollToOptions) => {
    list.scrollLeft += options.left ?? 0
    fireEvent.scroll(list)
  })
  Object.defineProperty(list, 'scrollBy', {
    configurable: true,
    value: scrollBy,
  })
  await userEvent.click(next)
  expect(scrollBy).toHaveBeenLastCalledWith({ left: 320, behavior: 'auto' })
  expect(previous).toBeEnabled()
  expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute(
    'aria-selected',
    'true'
  )

  list.scrollLeft = 500
  fireEvent.scroll(list)
  expect(next).toBeDisabled()
  expect(previous).toBeEnabled()
  previous.focus()
  await userEvent.keyboard('{Enter}')
  expect(scrollBy).toHaveBeenLastCalledWith({ left: -320, behavior: 'auto' })
})

it.each([
  { groups: [], label: 'empty' },
  { groups: ['All'], label: 'single' },
  { groups: ['All', 'Standard'], label: 'multiple' },
])('hides scroll controls when $label groups fit', ({ groups }) => {
  contentWidth = 200
  render(<GroupTabs groups={groups} />)
  expect(
    screen.queryByRole('button', { name: 'Scroll groups left' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Scroll groups right' })
  ).not.toBeInTheDocument()
})

it('updates controls when resizing makes groups fit or overflow again', () => {
  render(<GroupTabs />)
  expect(
    screen.getByRole('button', { name: 'Scroll groups right' })
  ).toBeVisible()
  act(() => {
    viewportWidth = 1000
    notifyResize()
  })
  expect(
    screen.queryByRole('button', { name: 'Scroll groups right' })
  ).not.toBeInTheDocument()
  act(() => {
    viewportWidth = 300
    notifyResize()
  })
  expect(
    screen.getByRole('button', { name: 'Scroll groups right' })
  ).toBeEnabled()
})

it('updates controls after groups change and keeps keyboard tab selection available', async () => {
  const user = userEvent.setup()
  const view = render(<GroupTabs />)
  await user.click(screen.getByRole('tab', { name: 'All' }))
  await user.keyboard('{ArrowRight}{Enter}')
  expect(screen.getByRole('tab', { name: 'Standard' })).toHaveAttribute(
    'aria-selected',
    'true'
  )

  contentWidth = 100
  view.rerender(<GroupTabs groups={['All']} />)
  expect(
    screen.queryByRole('button', { name: 'Scroll groups right' })
  ).not.toBeInTheDocument()
})

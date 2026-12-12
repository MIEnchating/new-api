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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import type { ApiKeyGroupOption } from '../api-key-group-combobox'

let shouldReduceMotion = false
const reducedMotionMediaQuery = window.matchMedia('(prefers-reduced-motion)')
Object.defineProperty(reducedMotionMediaQuery, 'matches', {
  configurable: true,
  get: () => shouldReduceMotion,
})
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => reducedMotionMediaQuery,
})

function setReducedMotion(value: boolean) {
  shouldReduceMotion = value
  reducedMotionMediaQuery.dispatchEvent(new Event('change'))
}

const { useState } = await import('react')
const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { ApiKeyGroupCombobox } = await import('../api-key-group-combobox')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: {
    en: {
      translation: {
        Auto: 'Auto',
        Ratio: 'Ratio',
        'Search...': 'Search...',
        'No group found.': 'No group found.',
        'Other groups': 'Other groups',
        'Select a group': 'Select a group',
        'Scheduled ratio active': 'Scheduled ratio active',
        'Time-based ratio enabled': 'Time-based ratio enabled',
      },
    },
  },
})

const options = [
  {
    value: 'auto',
    label: 'auto',
    desc: 'Global automatic routing',
    ratio: '自动',
  },
  { value: 'default', label: 'default', desc: 'User group', ratio: 1 },
  {
    value: 'vip',
    label: 'vip',
    desc: 'Priority group',
    ratio: 3,
    scheduleEnabled: true,
    scheduleActive: true,
  },
]

function Harness(props: {
  initialValue: string
  options?: ApiKeyGroupOption[]
  inline?: boolean
  disabled?: boolean
}) {
  const [value, setValue] = useState(props.initialValue)

  return (
    <I18nextProvider i18n={i18n}>
      <ApiKeyGroupCombobox
        inline={props.inline}
        disabled={props.disabled}
        options={props.options ?? options}
        value={value}
        onValueChange={setValue}
      />
      <output data-testid='selected-group'>{value}</output>
    </I18nextProvider>
  )
}

function getTrigger(): HTMLButtonElement {
  return screen.getByRole('combobox')
}

function getCommandItem(label: string): HTMLElement {
  const item = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
  ].find((candidate) => candidate.textContent?.includes(label))
  if (!item) {
    throw new Error(`Expected command item containing "${label}"`)
  }
  return item
}

describe('API key group combobox', () => {
  test('highlights the saved group when opening and reopening the picker', async () => {
    const user = userEvent.setup()
    render(<Harness initialValue='vip' />)

    await user.click(getTrigger())
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'Priority group'
    )
    await user.keyboard('{Escape}')
    await user.click(getTrigger())
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'Priority group'
    )
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('selected-group')).toHaveTextContent('vip')
  })

  test('filters the results by platform without committing a group and resets on reopen', async () => {
    const user = userEvent.setup()
    render(
      <Harness
        initialValue='auto'
        options={[
          options[0],
          { ...options[1], vendor: { id: 1, name: 'OpenAI' } },
          { ...options[2], vendor: { id: 2, name: 'Anthropic' } },
        ]}
      />
    )

    const trigger = getTrigger()
    await user.click(trigger)
    const platforms = screen.getByRole('navigation', { name: 'Platform' })
    expect(platforms.parentElement).toHaveClass('flex-col', 'sm:flex-row')
    expect(platforms).toHaveClass('overflow-x-auto', 'sm:overflow-y-auto')
    expect(screen.getByRole('listbox')).toHaveClass('overflow-y-auto')
    expect(
      within(platforms).getByRole('button', { name: 'All 3' })
    ).toHaveAttribute('aria-pressed', 'true')

    const anthropic = within(platforms).getByRole('button', {
      name: 'Anthropic 1',
    })
    anthropic.focus()
    await user.keyboard('{Enter}')
    expect(anthropic).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('option')).toHaveTextContent('vip')
    expect(screen.getByTestId('selected-group')).toHaveTextContent('auto')
    const search = screen.getByPlaceholderText('Search...')
    expect(search).toHaveFocus()
    await user.type(search, 'default')
    expect(screen.getByText('No group found.')).toBeVisible()
    await user.keyboard('{Escape}')

    await user.click(trigger)
    expect(screen.getByPlaceholderText('Search...')).toHaveValue('')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: 'Other groups 1' }))
    expect(screen.getByRole('option')).toHaveTextContent(
      'Global automatic routing'
    )
    await user.click(screen.getByRole('button', { name: 'OpenAI 1' }))
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('selected-group')).toHaveTextContent('default')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  test('shows vendor icons, searches by vendor and selects the original group', async () => {
    const user = userEvent.setup()
    const openAI = {
      id: 12,
      name: 'OpenAI',
      icon: 'OpenAI.role="img".aria-label="Configured vendor icon"',
    }
    render(
      <Harness
        initialValue='auto'
        options={[
          options[0],
          { ...options[1], vendor: openAI },
          { ...options[2], vendor: { id: 13, name: 'Anthropic' } },
          {
            value: 'gpt-backup',
            label: 'gpt-backup',
            ratio: 1,
            vendor: openAI,
          },
        ]}
      />
    )

    await user.click(getTrigger())
    const openAISection = screen.getByRole('group', { name: 'OpenAI' })
    expect(
      await screen.findByLabelText('Configured vendor icon')
    ).toBeInTheDocument()
    expect(within(openAISection).getAllByRole('option')).toHaveLength(2)
    expect(
      within(screen.getByRole('group', { name: 'Other groups' })).getByRole(
        'option'
      )
    ).toHaveTextContent('Global automatic routing')
    const search = screen.getByPlaceholderText('Search...')
    await user.type(search, 'missing')
    expect(screen.getByText('No group found.')).toBeVisible()
    expect(
      screen.queryByRole('group', { name: 'Other groups' })
    ).not.toBeInTheDocument()
    await user.clear(search)
    await user.type(search, 'ANTHROPIC')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(
      screen.queryByRole('group', { name: 'OpenAI' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('option')).toHaveTextContent('vip')
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('selected-group')).toHaveTextContent('vip')
    expect(getTrigger()).toHaveAttribute('aria-expanded', 'false')
  })

  test('uses the compact table capsules in the selected group and dropdown options', () => {
    setReducedMotion(false)
    render(<Harness initialValue='auto' />)

    const trigger = getTrigger()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('data-press-animation', 'none')
    const triggerIcon = trigger.querySelector('[data-slot="combobox-icon"]')
    expect(triggerIcon).not.toHaveClass('rotate-180')
    expect(trigger).toHaveAttribute('data-auto-group-effect', 'trigger')
    expect(trigger).not.toHaveClass('bg-linear-to-r', 'overflow-hidden')
    expect(trigger).toHaveClass('overflow-visible')

    const triggerFlowBorder = trigger.querySelector<HTMLElement>(
      '[data-auto-group-flow-border]'
    )
    expect(triggerFlowBorder).toHaveAttribute('aria-hidden', 'true')
    expect(triggerFlowBorder).toHaveClass(
      'pointer-events-none',
      'auto-group-flow-border'
    )

    const triggerRatio = within(trigger)
      .getByText('Auto')
      .closest('[data-slot="badge"]')
    expect(triggerRatio).toHaveTextContent('Auto')
    expect(triggerRatio).not.toHaveTextContent('Ratio')
    expect(triggerRatio).not.toHaveTextContent('x')
    expect(trigger).not.toHaveTextContent('自动')
    expect(triggerRatio).toHaveClass(
      'relative',
      'overflow-visible',
      'rounded-md',
      'h-5',
      'min-w-12'
    )
    expect(
      triggerRatio?.querySelector('[data-auto-group-flow-border]')
    ).toHaveClass('auto-group-flow-border-subtle')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('navigation', { name: 'Platform' })).toBeNull()
    expect(
      screen.queryByRole('group', { name: 'Other groups' })
    ).not.toBeInTheDocument()
    expect(triggerIcon).toHaveClass('rotate-180')

    const autoOption = getCommandItem('Global automatic routing')
    expect(autoOption).toHaveAttribute('data-auto-group-effect', 'option')
    expect(autoOption).toHaveAttribute('aria-selected', 'true')
    expect(autoOption).not.toHaveClass('bg-linear-to-r')
    expect(autoOption).toHaveClass('overflow-visible')
    expect(
      autoOption.querySelector('[data-auto-group-flow-border]')
    ).toBeInTheDocument()
    const optionRatio = within(autoOption)
      .getByText('Auto')
      .closest('[data-slot="badge"]')
    expect(optionRatio).toHaveTextContent('Auto')
    expect(optionRatio).not.toHaveTextContent('Ratio')
    expect(
      optionRatio?.querySelector('[data-auto-group-flow-border]')
    ).toHaveClass('auto-group-flow-border-subtle')

    const defaultOption = getCommandItem('User group')
    expect(defaultOption).not.toHaveAttribute('data-auto-group-effect')
    expect(defaultOption.querySelector('[data-auto-group-flow-border]')).toBe(
      null
    )
    const defaultRatio = within(defaultOption)
      .getByText('1x')
      .closest('[data-slot="badge"]')
    expect(defaultRatio).toHaveClass(
      'h-5',
      'min-w-12',
      'rounded-full',
      'tabular-nums',
      'border-muted-foreground/30'
    )
    expect(defaultRatio).not.toHaveTextContent('Ratio')
    expect(
      defaultOption.querySelector('[data-auto-group-effect="ratio"]')
    ).toBe(null)
  })

  test('keeps search and selection behavior while leaving normal groups unstyled', async () => {
    setReducedMotion(false)
    const { container } = render(<Harness initialValue='auto' />)

    const trigger = getTrigger()
    fireEvent.click(trigger)

    fireEvent.input(screen.getByPlaceholderText('Search...'), {
      target: { value: 'vip' },
    })

    const visibleOptions = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
    ]
    expect(
      visibleOptions.some((option) =>
        option.textContent?.includes('Global automatic routing')
      )
    ).toBe(false)
    const vipOption = getCommandItem('Priority group')
    expect(
      vipOption.querySelector('[data-group-ratio-schedule="active"]')
    ).toBeInTheDocument()
    fireEvent.click(vipOption)

    expect(within(container).getByTestId('selected-group')).toHaveTextContent(
      'vip'
    )
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).not.toHaveAttribute('data-auto-group-effect')
    expect(trigger.querySelector('[data-auto-group-flow-border]')).toBe(null)
    expect(
      trigger.querySelector('[data-group-ratio-schedule="active"]')
    ).toBeInTheDocument()
  })

  test('preserves the static Auto treatment but omits moving layers for reduced motion', async () => {
    setReducedMotion(true)
    render(<Harness initialValue='auto' />)

    const trigger = getTrigger()
    expect(trigger).toHaveAttribute('data-auto-group-effect', 'trigger')
    expect(trigger.querySelector('[data-auto-group-flow-border]')).toBe(null)
    expect(within(trigger).getByText('Auto')).toBeInTheDocument()

    fireEvent.click(trigger)
    const autoOption = getCommandItem('Global automatic routing')
    expect(autoOption).toHaveAttribute('data-auto-group-effect', 'option')
    expect(autoOption.querySelector('[data-auto-group-flow-border]')).toBe(null)
    expect(within(autoOption).getByText('Auto')).toBeInTheDocument()
    setReducedMotion(false)
  })
})

describe('API key inline group picker', () => {
  test.each(['', 'vip'])(
    'clicking a group keeps the list in place with initial selection "%s"',
    async (initialValue) => {
      const user = userEvent.setup()
      render(<Harness inline initialValue={initialValue} />)
      const list = screen.getByRole('listbox')
      const next = screen.getByRole('option', { name: /User group/ })
      const afterLayout = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
      await afterLayout()
      list.scrollTop = 120
      await user.click(next)
      await afterLayout()

      expect(
        screen.getByRole('status', { name: 'Selected group' })
      ).toHaveTextContent('default')
      expect(list.scrollTop).toBe(120)
    }
  )

  test('keeps a white check on hover and leaves space between inline options', async () => {
    const user = userEvent.setup()
    render(<Harness inline initialValue='vip' />)
    const selected = screen.getByRole('option', { name: /Priority group/ })
    const other = screen.getByRole('option', { name: /User group/ })
    await user.hover(other)
    await user.hover(selected)
    expect(selected).toHaveAttribute('aria-selected', 'true')
    expect(selected.querySelector('svg.lucide-check')).toHaveClass(
      'stroke-white'
    )
    expect(other).toHaveClass('mb-1', 'last:mb-0')
  })

  test('highlights and centers the saved group inside the list on opening', async () => {
    render(<Harness inline initialValue='vip' />)
    const list = screen.getByRole('listbox')
    const selectedGroup = screen.getByRole('option', { name: /Priority group/ })
    const scrollTo = vi.fn()
    list.scrollTo = scrollTo
    Object.defineProperty(list, 'clientHeight', { value: 300 })
    Object.defineProperty(selectedGroup, 'offsetTop', { value: 900 })
    Object.defineProperty(selectedGroup, 'offsetHeight', { value: 60 })

    expect(selectedGroup).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 780, behavior: 'auto' })
    })
    expect(screen.getByTestId('selected-group')).toHaveTextContent('vip')
  })

  test('locates the saved group when the form value and options arrive after opening', async () => {
    const onValueChange = vi.fn()
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ApiKeyGroupCombobox
          inline
          options={[]}
          value=''
          onValueChange={onValueChange}
        />
      </I18nextProvider>
    )
    rerender(
      <I18nextProvider i18n={i18n}>
        <ApiKeyGroupCombobox
          inline
          options={options}
          value='vip'
          onValueChange={onValueChange}
        />
      </I18nextProvider>
    )

    await waitFor(() => {
      expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
        'Priority group'
      )
    })
    expect(onValueChange).not.toHaveBeenCalled()
  })

  test('filters by vendor and searches without losing the selected group, then commits with the keyboard', async () => {
    const user = userEvent.setup()
    render(
      <Harness
        inline
        initialValue='default'
        options={[
          { ...options[1], vendor: { id: 1, name: 'OpenAI' } },
          { ...options[2], vendor: { id: 2, name: 'Anthropic' } },
        ]}
      />
    )
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Anthropic 1' }))
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(
      screen.getByRole('status', { name: 'Selected group' })
    ).toHaveTextContent('default')
    const search = screen.getByRole('combobox', { name: 'Search groups' })
    await user.type(search, 'missing')
    expect(screen.getByText('No group found.')).toBeVisible()
    expect(
      screen.getByRole('status', { name: 'Selected group' })
    ).toHaveTextContent('default')
    await user.clear(search)
    await user.type(search, 'Priority')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(
      screen.getByRole('status', { name: 'Selected group' })
    ).toHaveTextContent('vip')
    expect(screen.getByRole('option')).toBeVisible()
  })

  test('keeps descriptions available and separates status and ratio in wide lists', () => {
    const description =
      'A group description long enough to need truncation in a narrow list'
    render(
      <Harness
        inline
        initialValue='long-group'
        options={[
          {
            value: 'long-group',
            label: 'Long group name',
            desc: description,
            ratio: 1.5,
            performance: {
              group: 'long-group',
              success_rate: 0,
              recent_success_series: [{ ts: 3600, success_rate: 0 }],
            },
          },
        ]}
      />
    )
    const option = screen.getByRole('option', { name: /Long group name/ })
    const details = within(option).getByTitle(description)
    expect(details).toHaveClass('truncate', 'col-span-2', '@sm:col-span-1')
    expect(
      within(option).getByLabelText('Performance metrics for the last 24 hours')
    ).toHaveClass('col-span-2', '@sm:col-start-2', '@md:row-span-2')
    expect(within(option).getByText('1.5x')).toBeVisible()
    expect(within(option).getByText('0.00%')).toBeVisible()
    expect(
      within(option).getByRole('img', { name: 'Success rate' })
    ).toBeVisible()
    expect(within(option).getByText('Status')).toHaveClass('sr-only')
    expect(screen.getByRole('listbox')).toHaveClass(
      'overflow-y-auto',
      '@container',
      'max-h-[min(18rem,34dvh)]',
      'lg:max-h-none'
    )
    const summary = screen.getByRole('status', { name: 'Selected group' })
    expect(summary).toHaveTextContent('Long group name')
    expect(summary).toHaveTextContent('1.5x')
    expect(screen.getByRole('listbox')).not.toContainElement(summary)
  })

  test('shows empty results and prevents interaction while disabled', () => {
    const { rerender } = render(<Harness inline initialValue='' options={[]} />)
    expect(screen.getByText('No group found.')).toBeVisible()
    rerender(<Harness inline disabled initialValue='' />)
    expect(
      screen.getByRole('combobox', { name: 'Search groups' })
    ).toBeDisabled()
    expect(
      screen.getByRole('option', { name: /Priority group/ })
    ).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('option', { name: /Priority group/ }))
    expect(screen.getByTestId('selected-group')).toBeEmptyDOMElement()
  })
})

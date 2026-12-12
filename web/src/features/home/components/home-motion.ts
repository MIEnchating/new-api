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

/** React ref callback. Keep movement local to the artwork, outside React's render loop. */
export function attachHomeMotion(main: HTMLElement) {
  const hero = main.querySelector<HTMLElement>(
    '.home-hero, .home-original > section:first-child'
  )
  if (!hero) return

  let frame = 0
  let pointer: PointerEvent | null = null
  let highlighted: HTMLElement | null = null

  const render = () => {
    frame = 0
    const heroBounds = hero.getBoundingClientRect()
    // Scrolling can change the panel beneath a stationary pointer.
    const panel = pointer
      ? document
          .elementFromPoint(pointer.clientX, pointer.clientY)
          ?.closest<HTMLElement>(
            '.home-hero, .home-original > section:first-child, .home-workbench, .home-teams, .home-cta'
          )
      : null
    const bounds = panel === hero ? heroBounds : panel?.getBoundingClientRect()
    if (highlighted && highlighted !== panel) {
      highlighted.style.removeProperty('--light-x')
      highlighted.style.removeProperty('--light-y')
      highlighted.style.removeProperty('--pan-x')
      highlighted.style.removeProperty('--pan-y')
      highlighted.style.removeProperty('--tilt-x')
      highlighted.style.removeProperty('--tilt-y')
    }
    highlighted = panel ?? null
    if (panel && bounds && pointer) {
      const x = pointer.clientX - bounds.left
      const y = pointer.clientY - bounds.top
      panel.style.setProperty('--light-x', `${x}px`)
      panel.style.setProperty('--light-y', `${y}px`)
      if (panel === hero && bounds.width && bounds.height) {
        const horizontal = x / bounds.width - 0.5
        const vertical = y / bounds.height - 0.5
        hero.style.setProperty('--pan-x', `${horizontal * 44}px`)
        hero.style.setProperty('--pan-y', `${vertical * 30}px`)
        hero.style.setProperty('--tilt-x', `${vertical * -9}deg`)
        hero.style.setProperty('--tilt-y', `${horizontal * 12}deg`)
      }
    }
    hero.style.setProperty(
      '--scroll-shift',
      `${Math.min(70, Math.max(0, -heroBounds.top) * 0.14)}px`
    )
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render)
  }

  function move(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return
    pointer = event.type === 'pointerleave' ? null : event
    schedule()
  }

  schedule()
  main.addEventListener('pointermove', move)
  main.addEventListener('pointerleave', move)
  window.addEventListener('scroll', schedule, { passive: true })
  return () => {
    cancelAnimationFrame(frame)
    main.removeEventListener('pointermove', move)
    main.removeEventListener('pointerleave', move)
    window.removeEventListener('scroll', schedule)
    pointer = null
    render()
    hero.style.removeProperty('--scroll-shift')
  }
}

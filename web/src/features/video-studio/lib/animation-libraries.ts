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
export const gsapEnabled = import.meta.env.VITE_ANIMATION_GSAP !== 'false'

// Only the trusted distribution files are loaded by the host. The opaque
// frame creates local blob modules and runs all generated code in its worker.
export function animationLibraries(code: string | string[]) {
  const source = typeof code === 'string' ? code : code.join('\n')
  const needsThree = /\bTHREE\b/u.test(source)
  const needsGsap = /\bgsap\b/u.test(source)
  if (!needsThree && !needsGsap) return
  return Promise.all([
    needsThree ? import('./three-source') : undefined,
    import.meta.env.VITE_ANIMATION_GSAP !== 'false' && needsGsap
      ? import('gsap/dist/gsap.min.js?raw')
      : undefined,
  ]).then(([three, gsap]) => ({ three: three?.three, gsap: gsap?.default }))
}

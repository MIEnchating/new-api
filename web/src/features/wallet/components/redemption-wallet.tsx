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
import { useId } from 'react'

import '@/styles/wallet-redemption.css'

export function RedemptionWallet(props: { credited?: boolean }) {
  const id = useId()
  const paint = (name: string) => `url(#${id}-${name})`
  return (
    <svg
      aria-hidden='true'
      viewBox='0 0 260 184'
      fill='none'
      className='block w-full overflow-visible'
    >
      <defs>
        <linearGradient id={`${id}-leather`} x2='.54' y2='1'>
          <stop stopColor='#9ce8ff' />
          <stop offset='.35' stopColor='#589dff' />
          <stop offset='1' stopColor='#364cea' />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x2='1' y2='.6'>
          <stop stopColor='#4979ff' />
          <stop offset='1' stopColor='#2635b6' />
        </linearGradient>
        <linearGradient id={`${id}-gold`} x2='.42' y2='1'>
          <stop stopColor='#ffb830' />
          <stop offset='.36' stopColor='#fff7ae' />
          <stop offset='.64' stopColor='#ffdb54' />
          <stop offset='1' stopColor='#ff9a16' />
        </linearGradient>
        <linearGradient id={`${id}-amber`} x2='0' y2='1'>
          <stop stopColor='#ed7913' />
          <stop offset='1' stopColor='#ffc52d' />
        </linearGradient>
        <radialGradient id={`${id}-shadow`}>
          <stop stopColor='#364bda' stopOpacity='.38' />
          <stop offset='1' stopColor='#4666ff' stopOpacity='0' />
        </radialGradient>
        <path
          id={`${id}-star`}
          d='M0 -12Q1 -1 10 0Q1 1 0 12Q-1 1 -10 0Q-1 -1 0 -12'
        />
      </defs>
      <ellipse cx='131' cy='163' rx='87' ry='12' fill={paint('shadow')} />
      <g className='redeem-sparks'>
        <use href={`#${id}-star`} x='43' y='65' fill='#fbb529' />
        <use href={`#${id}-star`} x='218' y='104' fill='#689cff' />
        <use href={`#${id}-star`} x='183' y='29' fill='#fbb529' />
        <path
          d='M30 106l-8 4M89 31l-5 -8M211 61l8 -6'
          stroke='#7d9aff'
          strokeWidth='5'
          strokeLinecap='round'
        />
        <path
          d='M53 140l-4 6M231 77l7 1'
          stroke='#ffb436'
          strokeWidth='5'
          strokeLinecap='round'
        />
      </g>
      <g className='redeem-wallet'>
        <g transform='rotate(-8 130 112)'>
          <path
            d='M65 85Q65 72 80 68L177 47Q192 44 192 62V123H65Z'
            fill={paint('edge')}
          />
          <rect
            x='79'
            y='49'
            width='96'
            height='64'
            rx='9'
            transform='rotate(-8 127 81)'
            fill={paint('gold')}
            stroke='#ffed9f'
            strokeWidth='2'
          />
          <rect
            x='91'
            y='59'
            width='94'
            height='64'
            rx='9'
            transform='rotate(12 138 91)'
            fill='#90f2de'
            stroke='#d1fff0'
            strokeWidth='2'
          />
          <g className='redeem-coin'>
            <circle cx='141' cy='51' r='30' fill={paint('amber')} />
            <circle
              cx='138'
              cy='48'
              r='30'
              fill={paint('gold')}
              stroke='#fff6c2'
              strokeWidth='2'
            />
            <circle
              cx='138'
              cy='48'
              r='23'
              fill={paint('amber')}
              stroke='#ffe888'
              strokeWidth='2'
            />
            {props.credited ? (
              <path
                d='M126 48l8 8 16 -16'
                stroke='#fff5b1'
                strokeWidth='6'
                strokeLinecap='round'
                strokeLinejoin='round'
              />
            ) : (
              <path
                d='M138 31l5 11 12 1 -9 9 2 12 -10 -6 -11 6 2 -12 -8 -9 12 -1Z'
                fill='#fff5b1'
              />
            )}
          </g>
          <rect
            x='65'
            y='76'
            width='130'
            height='82'
            rx='15'
            fill={paint('edge')}
          />
          <rect
            x='63'
            y='73'
            width='128'
            height='80'
            rx='14'
            fill={paint('leather')}
            stroke='#94caff'
            strokeWidth='1.5'
          />
          <rect
            x='70'
            y='80'
            width='114'
            height='66'
            rx='9'
            stroke='#d2edff'
            strokeDasharray='4 4'
            strokeOpacity='.72'
          />
          <rect
            x='150'
            y='101'
            width='48'
            height='32'
            rx='12'
            fill='#1c35ad'
            opacity='.48'
          />
          <rect
            x='150'
            y='97'
            width='48'
            height='32'
            rx='12'
            fill={paint('edge')}
            stroke='#86b3ff'
            strokeWidth='1.5'
          />
          <circle
            cx='166'
            cy='113'
            r='8'
            fill={paint('gold')}
            stroke='#ffefb0'
          />
          <path
            d='M83 132h19'
            stroke='#c6eaff'
            strokeWidth='4'
            strokeLinecap='round'
          />
        </g>
      </g>
    </svg>
  )
}

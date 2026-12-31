import React from 'react'

// A screen-printed waterfront. The stepped skyline and the road use separate
// plates, letting the sun rise behind them without moving the page content.
export default function Coast() {
  return (
    <svg className="coast" viewBox="0 0 600 235" aria-hidden="true">
      <defs>
        <pattern id="glass" width="8" height="10" patternUnits="userSpaceOnUse">
          <rect width="5" height="6" x="1" y="2" fill="currentColor" />
        </pattern>
        <pattern id="surf" width="72" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 3h48M24 9h40" stroke="#cfbea5" strokeWidth="2" />
        </pattern>
        <path id="frond" d="M0 0 Q36 -35 81 2L68 -3L73 2L60 -3L55 0L42 -5L48 0L32 -2L34 2L17 -1L16 2Z" />
        <g id="palm" fill="currentColor">
          <path d="M0 0Q-28 54 -27 155H-15Q-21 66 4 0" />
          {[
            [-25, 1, 1],
            [12, 1, 0.89],
            [55, 1, 0.84],
            [-62, 1, 0.8],
            [-16, -1, 0.96],
            [23, -1, 0.98],
            [65, -1, 0.84],
          ].map(([a, x, y]) => (
            <use key={a} href="#frond" transform={'scale(' + x + ' 1) rotate(' + a + ') scale(' + y + ')'} />
          ))}
        </g>
      </defs>
      <g className="sun">
        <circle cx="322" cy="123" r="103" fill="#fe542c" />
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <path key={i} d={'M215 ' + (98 + i * 13) + 'h214'} stroke="#faf8f1" strokeWidth={1 + i * 0.85} />
        ))}
      </g>
      <path
        d="M35 187H127V161H147V154H165V177H175V101H190V96H192V80H194V96H206V101H210V140H226V118H232V112H251V182H375V145H403V123H415V115H417V123H436V168H510V205H35Z"
        fill="#d7c7af"
      />
      <path d="M191 120h11v51h-11zM232 126h14v48h-14zM410 132h20v41h-20z" fill="url(#glass)" />
      <path
        fill="currentColor"
        d="M29 191H82V181H121V175H176V182H209V159H247V170H271V148H276V140H291V147H297V185H310V174H341V162H353V155H376V147H406V179H421V164H487V152H497V165H563V181H600V197H29Z"
      />
      <rect x="46" y="200" width="445" height="35" fill="url(#surf)" />
      <path fill="currentColor" d="M600 166V235H90Q337 217 600 166Z" />
      <path
        fill="#faf8f1"
        d="M269 231L310 226L299 231ZM332 222L375 215L363 220ZM392 211L434 203L422 208ZM456 199L486 193L477 197Z"
      />
      <use href="#palm" transform="translate(498 70) rotate(5)" />
      <use href="#palm" transform="translate(553 101) scale(.67) rotate(-10)" />
      <use href="#palm" transform="translate(129 137) scale(.39) rotate(7)" />
      <g stroke="currentColor" fill="none" strokeWidth="2.5">
        <path d="M185 62q10 -3 14 5q4 -9 14 -10M230 47q7 0 11 4q2 -6 12 -7M313 86q7 -3 15 4q1 -7 14 -10" />
      </g>
    </svg>
  )
}

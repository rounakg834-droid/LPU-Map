import { TurnInstruction } from '../types/navigation';

/**
 * Builds the DOM element highlighting an upcoming turning corner on 2D and 3D maps.
 */
export function createTurnHighlightElement(turn: TurnInstruction): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'pointer-events-none select-none';
  el.setAttribute('data-testid', 'active-turn-highlight');
  el.style.zIndex = '35';

  const wrap = document.createElement('div');
  wrap.className = 'relative flex items-center justify-center';

  const pulse = document.createElement('div');
  pulse.className = 'absolute w-8 h-8 rounded-full bg-amber-400/45 border-2 border-amber-300 animate-ping';

  const badge = document.createElement('div');
  badge.className =
    'relative w-6 h-6 rounded-full bg-amber-500 text-slate-950 font-black text-xs border-2 border-white shadow-[0_2px_8px_rgba(0,0,0,0.4)] flex items-center justify-center';

  let symbol = '↑';
  if (turn.maneuver === 'turn_left' || turn.maneuver === 'sharp_left') {
    symbol = '↰';
  } else if (turn.maneuver === 'turn_right' || turn.maneuver === 'sharp_right') {
    symbol = '↱';
  } else if (turn.maneuver === 'slight_left') {
    symbol = '↖';
  } else if (turn.maneuver === 'slight_right') {
    symbol = '↗';
  }

  badge.textContent = symbol;
  wrap.appendChild(pulse);
  wrap.appendChild(badge);
  el.appendChild(wrap);

  return el;
}

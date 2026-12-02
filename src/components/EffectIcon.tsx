import React, { useId } from 'react';
import type { EffectSymbolId } from '../types/alchemy.ts';

export const EffectGlyph: React.FC<{
  symbol: EffectSymbolId;
  color: string;
  imageUrl?: string;
}> = ({ symbol, color, imageUrl }) => {
  const clipId = useId();

  if (imageUrl) {
    return (
      <g>
        <defs>
          <clipPath id={clipId}>
            <circle cx="0" cy="0" r="17" />
          </clipPath>
        </defs>
        <image
          href={imageUrl}
          x="-17"
          y="-17"
          width="34"
          height="34"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clipId})`}
        />
      </g>
    );
  }

  switch (symbol) {
    case 'drop':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 -13 C5 -7 9 -2 9 3 A9 9 0 1 1 -9 3 C-9 -2 -5 -7 0 -13 Z"
            fill={color}
            fillOpacity="0.18"
          />
          <path d="M-3.5 4 A4 4 0 0 0 1 8" strokeWidth="1.5" />
        </g>
      );
    case 'flame':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 -14 C3 -8 10 -5 10 3 C10 9 5.5 13 0 13 C-5.5 13 -10 9 -10 3 C-10 -2 -6 -6 -4 -9 C-3 -5 -1 -4 0 -14 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path
            d="M0 1 C2 4 4 6 4 8.5 A4 4 0 1 1 -4 8.5 C-4 6 -2 4 0 1 Z"
            fill={color}
            fillOpacity="0.38"
          />
        </g>
      );
    case 'snowflake':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="0" y1="-13" x2="0" y2="13" />
          <line x1="-11.3" y1="-6.5" x2="11.3" y2="6.5" />
          <line x1="-11.3" y1="6.5" x2="11.3" y2="-6.5" />
          <polyline points="-3,-10 0,-7 3,-10" />
          <polyline points="-3,10 0,7 3,10" />
          <polyline points="7,-7.5 6,-3.5 10,-2.5" />
          <polyline points="-7,7.5 -6,3.5 -10,2.5" />
          <circle cx="0" cy="0" r="3" fill={color} fillOpacity="0.28" />
        </g>
      );
    case 'skull':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-9 -1 C-9 -7.5 -5 -12 0 -12 C5 -12 9 -7.5 9 -1 C9 3 7 5.5 5 7 V11 H-5 V7 C-7 5.5 -9 3 -9 -1 Z"
            fill={color}
            fillOpacity="0.16"
          />
          <circle cx="-3.5" cy="-1.5" r="2" fill={color} />
          <circle cx="3.5" cy="-1.5" r="2" fill={color} />
          <path d="M-2 7 V11 M2 7 V11" strokeWidth="1.5" />
        </g>
      );
    case 'shield':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 -13 L10 -8 V1 C10 7.5 5.5 11.5 0 14 C-5.5 11.5 -10 7.5 -10 1 V-8 Z"
            fill={color}
            fillOpacity="0.18"
          />
          <path d="M0 -8 V9 M-5 -1 H5" strokeWidth="1.6" />
        </g>
      );
    case 'eye':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-12 0 C-7 -7.5 7 -7.5 12 0 C7 7.5 -7 7.5 -12 0 Z"
            fill={color}
            fillOpacity="0.16"
          />
          <circle cx="0" cy="0" r="4.2" />
          <circle cx="0" cy="0" r="1.5" fill={color} />
        </g>
      );
    case 'bolt':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <polygon points="2,-13 -8,1 -1,1 -3,13 8,-1 1,-1" fill={color} fillOpacity="0.24" />
        </g>
      );
    case 'star':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <polygon
            points="0,-13 3.8,-4.2 13,0 3.8,4.2 0,13 -3.8,4.2 -13,0 -3.8,-4.2"
            fill={color}
            fillOpacity="0.2"
          />
          <circle cx="0" cy="0" r="2.2" fill={color} />
        </g>
      );
    case 'moon':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M3 -11 A10 10 0 1 0 11 5 A8 8 0 1 1 3 -11 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <circle cx="6" cy="-5" r="1.2" fill={color} />
        </g>
      );
    case 'sun':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="0" r="5.5" fill={color} fillOpacity="0.22" />
          <line x1="0" y1="-12.5" x2="0" y2="-9" />
          <line x1="0" y1="9" x2="0" y2="12.5" />
          <line x1="-12.5" y1="0" x2="-9" y2="0" />
          <line x1="9" y1="0" x2="12.5" y2="0" />
          <line x1="-8.8" y1="-8.8" x2="-6.4" y2="-6.4" />
          <line x1="6.4" y1="6.4" x2="8.8" y2="8.8" />
          <line x1="-8.8" y1="8.8" x2="-6.4" y2="6.4" />
          <line x1="6.4" y1="-6.4" x2="8.8" y2="-8.8" />
        </g>
      );
    case 'heart':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 11 C-7 6 -11 1.5 -11 -3.5 C-11 -7.5 -7.5 -10.5 -4 -10.5 C-1.8 -10.5 0 -9 0 -7.2 C0 -9 1.8 -10.5 4 -10.5 C7.5 -10.5 11 -7.5 11 -3.5 C11 1.5 7 6 0 11 Z"
            fill={color}
            fillOpacity="0.22"
          />
        </g>
      );
    case 'dagger':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M0 -13 L3.5 -3 L1.8 4 H-1.8 L-3.5 -3 Z" fill={color} fillOpacity="0.2" />
          <line x1="-6" y1="4" x2="6" y2="4" />
          <line x1="0" y1="4" x2="0" y2="12" />
          <circle cx="0" cy="12" r="1.4" fill={color} />
        </g>
      );
    case 'leaf':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M9 -10 C-1 -10 -10 -2 -10 8 C0 8 9 0 9 -10 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M-11 10 L5 -6" />
          <path d="M-3 2 H3 M0 -1 V-6" strokeWidth="1.4" />
        </g>
      );
    case 'spiral':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M0 0 C2.5 0 3.5 -3 1 -4.5 C-3 -6.5 -7 -2.5 -6.5 2 C-6 8 1.5 10.5 6.5 7 C11.5 3.5 11 -5.5 5 -10 C-1 -14 -9.5 -10.5 -11.5 -3" />
        </g>
      );
    case 'crown':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <polygon
            points="-10,7 -11,-6 -4.5,0 0,-9 4.5,0 11,-6 10,7"
            fill={color}
            fillOpacity="0.2"
          />
          <line x1="-10" y1="10.5" x2="10" y2="10.5" />
        </g>
      );
    case 'hourglass':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="-8" y1="-11" x2="8" y2="-11" />
          <line x1="-8" y1="11" x2="8" y2="11" />
          <path
            d="M-6.5 -11 C-6.5 -4.5 -1.5 -1.5 0 0 C1.5 -1.5 6.5 -4.5 6.5 -11 Z"
            fill={color}
            fillOpacity="0.18"
          />
          <path
            d="M-6.5 11 C-6.5 4.5 -1.5 1.5 0 0 C1.5 1.5 6.5 4.5 6.5 11 Z"
            fill={color}
            fillOpacity="0.28"
          />
        </g>
      );
    case 'mushroom':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-11 1 C-11 -6.5 -6 -11.5 0 -11.5 C6 -11.5 11 -6.5 11 1 Z"
            fill={color}
            fillOpacity="0.22"
          />
          <path d="M-3.5 1 V9.5 C-3.5 11.2 3.5 11.2 3.5 9.5 V1" fill={color} fillOpacity="0.12" />
          <circle cx="-4" cy="-4.5" r="1.4" fill={color} />
          <circle cx="3.5" cy="-5.5" r="1.1" fill={color} />
          <circle cx="0.5" cy="-2" r="1" fill={color} />
        </g>
      );
    case 'gem':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <polygon
            points="-6,-11 6,-11 12,-3 0,12 -12,-3"
            fill={color}
            fillOpacity="0.2"
          />
          <polyline points="-12,-3 12,-3" />
          <polyline points="-6,-11 -3,-3 0,12 3,-3 6,-11" strokeWidth="1.4" />
        </g>
      );
    case 'flask':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-3.5 -12 H3.5 M-2.5 -12 V-6 L-9.5 4.5 C-11 7 -9 11 -5.5 11 H5.5 C9 11 11 7 9.5 4.5 L2.5 -6 V-12"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M-7 4 C-3 2 3 6 7 4" strokeWidth="1.5" />
        </g>
      );
    case 'feather':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M9 -11 C2 -11 -4 -6 -6 3 C-1 2 6 -2 9 -11 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M-10 11 C-7 5 -1 -2 8 -10" />
          <path d="M-3 1 H3 M-1 -3 H5" strokeWidth="1.4" />
        </g>
      );
    case 'flower':
      return (
        <g stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="-7" r="3.5" fill={color} fillOpacity="0.18" />
          <circle cx="6.6" cy="-2.2" r="3.5" fill={color} fillOpacity="0.18" />
          <circle cx="4.1" cy="5.6" r="3.5" fill={color} fillOpacity="0.18" />
          <circle cx="-4.1" cy="5.6" r="3.5" fill={color} fillOpacity="0.18" />
          <circle cx="-6.6" cy="-2.2" r="3.5" fill={color} fillOpacity="0.18" />
          <circle cx="0" cy="0" r="3" fill={color} />
        </g>
      );
    case 'root':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M0 -12 V2 C0 6 -4 8 -7 12 M0 2 C0 6 4 9 7 12 M0 -3 C-4 -1 -7 1 -10 5 M0 -5 C4 -3 7 0 9 4" />
          <path d="M-3 -12 H3" />
        </g>
      );
    case 'berry':
      return (
        <g stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-2 -11 C0 -7 1 -4 0 -1 M-2 -11 C2 -11 5 -9 6 -6" />
          <circle cx="-4.5" cy="4.5" r="4.5" fill={color} fillOpacity="0.22" />
          <circle cx="4.5" cy="4.5" r="4.5" fill={color} fillOpacity="0.22" />
          <circle cx="0" cy="-1.5" r="4" fill={color} fillOpacity="0.28" />
        </g>
      );
    case 'seed':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 -11 C5 -6 7 1 6 6 C5 9.5 2.5 11 0 11 C-2.5 11 -5 9.5 -6 6 C-7 1 -5 -6 0 -11 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M0 -6 V7" strokeWidth="1.4" />
        </g>
      );
    case 'wing':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-11 7 C-10 -4 -2 -11 11 -10 C7 -5 5 -1 10 0 C5 2 3 5 7 7 C2 8 -3 10 -11 7 Z"
            fill={color}
            fillOpacity="0.2"
          />
        </g>
      );
    case 'claw':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-8 -9 C-3 -5 -1 2 -3 10" />
          <path d="M0 -11 C4 -5 5 2 3 11" />
          <path d="M8 -8 C10 -2 10 4 8 10" />
        </g>
      );
    case 'bone':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-8 -5 A3 3 0 1 1 -5 -8 L8 5 A3 3 0 1 1 5 8 Z"
            fill={color}
            fillOpacity="0.18"
          />
        </g>
      );
    case 'spider':
      return (
        <g stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="3" r="4.5" fill={color} fillOpacity="0.25" />
          <circle cx="0" cy="-4" r="2.8" fill={color} fillOpacity="0.25" />
          <path d="M-3 -3 L-10 -8 M3 -3 L10 -8 M-4 0 L-11 -1 M4 0 L11 -1 M-4 3 L-11 6 M4 3 L11 6 M-3 6 L-8 12 M3 6 L8 12" />
        </g>
      );
    case 'serpent':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-5 -8 C-9 -8 -9 -3 -3 -2 C5 -1 8 3 4 7 C0 10 -6 8 -8 11" />
          <circle cx="-4" cy="-9" r="2.3" fill={color} />
          <path d="M-6 -10 L-10 -11 M-6 -8 L-10 -7" strokeWidth="1.4" />
        </g>
      );
    case 'paw':
      return (
        <g stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <ellipse cx="0" cy="5" rx="5.5" ry="4.5" fill={color} fillOpacity="0.22" />
          <circle cx="-7.5" cy="-1.5" r="2" fill={color} fillOpacity="0.22" />
          <circle cx="-2.8" cy="-6" r="2.1" fill={color} fillOpacity="0.22" />
          <circle cx="2.8" cy="-6" r="2.1" fill={color} fillOpacity="0.22" />
          <circle cx="7.5" cy="-1.5" r="2" fill={color} fillOpacity="0.22" />
        </g>
      );
    case 'cloud':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-6 7 H7 A4.5 4.5 0 0 0 8 -2 A6 6 0 0 0 -4 -4 A5 5 0 0 0 -6 7 Z"
            fill={color}
            fillOpacity="0.2"
          />
        </g>
      );
    case 'wave':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M-11 -2 C-7 -7 -3 -7 0 -2 C3 3 7 3 11 -2" />
          <path d="M-11 5 C-7 0 -3 0 0 5 C3 10 7 10 11 5" />
        </g>
      );
    case 'mountain':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <polygon points="-12,9 -3,-8 3,2 7,-3 12,9" fill={color} fillOpacity="0.2" />
          <polyline points="-6,-2 -3,-4 0,-2" strokeWidth="1.4" />
        </g>
      );
    case 'eclipse':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="0" r="9.5" />
          <circle cx="2.5" cy="-1.5" r="7" fill={color} fillOpacity="0.28" />
        </g>
      );
    case 'orb':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="0" r="9.5" fill={color} fillOpacity="0.18" />
          <ellipse cx="0" cy="0" rx="9.5" ry="3.5" strokeWidth="1.4" />
          <circle cx="0" cy="0" r="2.2" fill={color} />
        </g>
      );
    case 'rune':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="0" y1="-12" x2="0" y2="12" />
          <polyline points="0,-11 7,-4 0,2" />
          <polyline points="0,-2 -7,5 0,11" />
        </g>
      );
    case 'key':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="-5.5" cy="-5.5" r="4.5" fill={color} fillOpacity="0.2" />
          <path d="M-2 -2 L9 9 M6 6 L9 3 M3.5 8.5 L6.5 5.5" />
        </g>
      );
    case 'lock':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <rect x="-8" y="-2" width="16" height="12" rx="2" fill={color} fillOpacity="0.2" />
          <path d="M-4.5 -2 V-6.5 A4.5 4.5 0 0 1 4.5 -6.5 V-2" />
          <circle cx="0" cy="4" r="1.6" fill={color} />
        </g>
      );
    case 'chain':
      return (
        <g stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <rect x="-9" y="-9" width="8" height="11" rx="4" transform="rotate(-35 -5 -3.5)" />
          <rect x="1" y="-2" width="8" height="11" rx="4" transform="rotate(-35 5 3.5)" />
          <line x1="-2.5" y1="-2.5" x2="2.5" y2="2.5" />
        </g>
      );
    case 'bell':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M0 -11 C-4.5 -11 -7 -7 -7 -1 V4 L-10 7 H10 L7 4 V-1 C7 -7 4.5 -11 0 -11 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M-2.5 7 A2.5 2.5 0 0 0 2.5 7" />
        </g>
      );
    case 'book':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-10 -8 C-6 -10 -2 -9 0 -7 C2 -9 6 -10 10 -8 V8 C6 6 2 7 0 9 C-2 7 -6 6 -10 8 Z"
            fill={color}
            fillOpacity="0.18"
          />
          <line x1="0" y1="-7" x2="0" y2="9" />
        </g>
      );
    case 'scroll':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-7 -9 H8 A2.5 2.5 0 0 1 8 -4 H6 V8 A2.5 2.5 0 0 1 3.5 10.5 H-8.5 A2.5 2.5 0 0 1 -8.5 5.5 H-7 Z"
            fill={color}
            fillOpacity="0.18"
          />
          <line x1="-3.5" y1="-3" x2="2.5" y2="-3" strokeWidth="1.4" />
          <line x1="-3.5" y1="1.5" x2="2.5" y2="1.5" strokeWidth="1.4" />
        </g>
      );
    case 'cauldron':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path
            d="M-9 -4 H9 C10 3 6.5 9 0 9 C-6.5 9 -10 3 -9 -4 Z"
            fill={color}
            fillOpacity="0.2"
          />
          <path d="M-10 -4 H10 M-5 9 L-7 12 M5 9 L7 12" />
          <circle cx="-2" cy="-8.5" r="1.2" fill={color} />
          <circle cx="3" cy="-10" r="1.4" fill={color} />
        </g>
      );
    case 'scales':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="0" y1="-11" x2="0" y2="10" />
          <line x1="-5" y1="10" x2="5" y2="10" />
          <line x1="-10" y1="-7" x2="10" y2="-7" />
          <path d="M-10 -7 L-12 2 H-8 Z M10 -7 L8 2 H12 Z" fill={color} fillOpacity="0.2" />
        </g>
      );
    case 'compass':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="0" r="10" fill={color} fillOpacity="0.14" />
          <polygon points="4,-4 1,2 -4,4 -1,-2" fill={color} fillOpacity="0.35" />
        </g>
      );
    case 'anchor':
      return (
        <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="0" cy="-8.5" r="2.5" />
          <line x1="0" y1="-6" x2="0" y2="10" />
          <line x1="-5" y1="-2" x2="5" y2="-2" />
          <path d="M-9 3 C-8 8 -4 11 0 11 C4 11 8 8 9 3" />
        </g>
      );
  }
};

export const SolventGlyph: React.FC<{ color?: string; imageUrl?: string }> = ({
  color = '#4DA6C9',
  imageUrl,
}) => {
  const clipId = useId();
  if (imageUrl) {
    return (
      <g>
        <defs>
          <clipPath id={clipId}>
            <circle cx="0" cy="0" r="17" />
          </clipPath>
        </defs>
        <image
          href={imageUrl}
          x="-17"
          y="-17"
          width="34"
          height="34"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clipId})`}
        />
      </g>
    );
  }
  return (
    <g stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <path
        d="M-3.5 -12 H3.5 M-2.5 -12 V-6 L-9.5 4.5 C-11 7 -9 11 -5.5 11 H5.5 C9 11 11 7 9.5 4.5 L2.5 -6 V-12"
        fill={color}
        fillOpacity="0.18"
      />
      <path d="M-7 4 C-3 2 3 6 7 4" strokeWidth="1.5" />
    </g>
  );
};

export const EffectIcon: React.FC<{
  symbol: EffectSymbolId;
  color: string;
  imageUrl?: string;
  size?: number;
}> = ({ symbol, color, imageUrl, size = 28 }) => {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size, borderColor: color }}
        className="shrink-0 rounded-full border object-cover"
      />
    );
  }
  return (
    <svg width={size} height={size} viewBox="-16 -16 32 32" className="shrink-0" aria-hidden="true">
      <EffectGlyph symbol={symbol} color={color} />
    </svg>
  );
};

export const MortarSvg: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M4 11h16a8 8 0 0 1-16 0Z" />
    <path d="M8 19h8" />
    <path d="m14.5 11 4.5-6.5" />
  </svg>
);

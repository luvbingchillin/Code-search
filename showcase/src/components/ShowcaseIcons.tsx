import React from 'react';

// Direct CSR icon imports (bypasses the 4,500-module @phosphor-icons/react barrel)
export { AirplaneTiltIcon as AirplaneTilt } from '@phosphor-icons/react/dist/csr/AirplaneTilt';
export { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
export { ArrowRightIcon as ArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
export { ArrowSquareOutIcon as ArrowSquareOut } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
export { CheckIcon as Check } from '@phosphor-icons/react/dist/csr/Check';
export { CheckCircleIcon as CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
export { CopyIcon as Copy } from '@phosphor-icons/react/dist/csr/Copy';
export { EyeIcon as Eye } from '@phosphor-icons/react/dist/csr/Eye';
export { EyeSlashIcon as EyeSlash } from '@phosphor-icons/react/dist/csr/EyeSlash';
export { FileCodeIcon as FileCode } from '@phosphor-icons/react/dist/csr/FileCode';
export { GitBranchIcon as GitBranch } from '@phosphor-icons/react/dist/csr/GitBranch';
export { ListIcon as List } from '@phosphor-icons/react/dist/csr/List';
export { MagnetIcon as Magnet } from '@phosphor-icons/react/dist/csr/Magnet';
export { MagnifyingGlassIcon as MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
export { ScissorsIcon as Scissors } from '@phosphor-icons/react/dist/csr/Scissors';
export { ShieldCheckIcon as ShieldCheck } from '@phosphor-icons/react/dist/csr/ShieldCheck';
export { StackIcon as Stack } from '@phosphor-icons/react/dist/csr/Stack';
export { TerminalWindowIcon as TerminalWindow } from '@phosphor-icons/react/dist/csr/TerminalWindow';
export { WarningOctagonIcon as WarningOctagon } from '@phosphor-icons/react/dist/csr/WarningOctagon';
export { WifiHighIcon as WifiHigh } from '@phosphor-icons/react/dist/csr/WifiHigh';
export { WifiSlashIcon as WifiSlash } from '@phosphor-icons/react/dist/csr/WifiSlash';
export { XIcon as X } from '@phosphor-icons/react/dist/csr/X';

export interface CustomIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
}

/**
 * Unified CodeSeek Brand Mark — Geometric code-prism & strata aperture (16x16 grid).
 */
export const BrandMarkIcon: React.FC<CustomIconProps> = ({
  size = 16,
  className = '',
  ...props
}) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <polygon
      points="8,1.5 14.5,5.25 14.5,10.75 8,14.5 1.5,10.75 1.5,5.25"
      fill="currentColor"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
    <path
      d="M5.2 6.2L3.5 8L5.2 9.8M10.8 6.2L12.5 8L10.8 9.8"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="8" cy="8" r="1.35" fill="currentColor" />
  </svg>
);

/**
 * 3D Strata Icon — Stacked isometric architectural planes with vertical call axis.
 */
export const StrataIcon: React.FC<CustomIconProps> = ({
  size = 16,
  className = '',
  ...props
}) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <polygon
      points="8,2 14,5 8,8 2,5"
      fill="currentColor"
      fillOpacity="0.22"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
    <path
      d="M2.2 8.2L8 11.1L13.8 8.2M2.2 11.2L8 14.1L13.8 11.2"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M8 5V11"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
      strokeDasharray="1.5 1.5"
    />
  </svg>
);

/**
 * Local WebGPU Engine Icon — Precision 2x2 tensor compute die with bus traces.
 */
export const LocalEngineIcon: React.FC<CustomIconProps> = ({
  size = 16,
  className = '',
  ...props
}) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <rect
      x="3.5"
      y="3.5"
      width="9"
      height="9"
      rx="1.75"
      fill="currentColor"
      fillOpacity="0.18"
      stroke="currentColor"
      strokeWidth="1.3"
    />
    <rect x="5.6" y="5.6" width="1.9" height="1.9" rx="0.4" fill="currentColor" />
    <rect x="8.5" y="5.6" width="1.9" height="1.9" rx="0.4" fill="currentColor" fillOpacity="0.65" />
    <rect x="5.6" y="8.5" width="1.9" height="1.9" rx="0.4" fill="currentColor" fillOpacity="0.65" />
    <rect x="8.5" y="8.5" width="1.9" height="1.9" rx="0.4" fill="currentColor" />
    <path
      d="M6 1.5V3.5M10 1.5V3.5M6 12.5V14.5M10 12.5V14.5M1.5 6H3.5M1.5 10H3.5M12.5 6H14.5M12.5 10H14.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * Call Graph Icon — Directed AST caller -> callees graph glyph.
 */
export const CallGraphIcon: React.FC<CustomIconProps> = ({
  size = 16,
  className = '',
  ...props
}) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={className}
    {...props}
  >
    <circle cx="3.5" cy="8" r="2" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="12.5" cy="4" r="1.85" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="12.5" cy="12" r="1.85" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.3" />
    <path
      d="M5.5 7.4C7.6 6.8 8.2 4.3 10.5 4.1M5.5 8.6C7.6 9.2 8.2 11.7 10.5 11.9"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
    />
  </svg>
);

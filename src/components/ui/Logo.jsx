import { cn } from '../../lib/cn.js';
import { LOGO_SYMBOL, LOGO_VIEWBOX, LOGO_WORDMARK } from './logoPaths.js';

const TONES = {
  light: { upper: '#0F172A', lower: '#0D9488' },
  dark: { upper: '#F8FAFC', lower: '#0D9488' },
  monochrome: { upper: 'currentColor', lower: 'currentColor' },
};

/**
 * OPDFlow brand logo: a medical plus split by a smooth S-shaped negative-space curve,
 * paired with the Manrope 700 wordmark as outlined vector paths.
 *
 * `size` is the rendered height in pixels; width scales from the viewBox.
 * Variants: light (navy + teal), dark (clinical white + teal on navy surfaces),
 * monochrome (single currentColor for print or forced-colour contexts).
 */
export function Logo({ size = 28, variant = 'light', className, iconOnly = false, ...props }) {
  const tone = TONES[variant] || TONES.light;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={iconOnly ? '0 0 64 64' : `0 0 ${LOGO_VIEWBOX.width} ${LOGO_VIEWBOX.height}`}
      role="img"
      aria-label="OPDFlow"
      focusable="false"
      className={cn('block shrink-0', className)}
      style={{ height: size, width: iconOnly ? size : 'auto' }}
      {...props}
    >
      <path d={LOGO_SYMBOL.upper} fill={tone.upper} />
      <path d={LOGO_SYMBOL.lower} fill={tone.lower} />
      {iconOnly ? null : (
        <>
          <path d={LOGO_WORDMARK.opd} fill={tone.upper} />
          <path d={LOGO_WORDMARK.flow} fill={tone.lower} />
        </>
      )}
    </svg>
  );
}

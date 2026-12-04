# Design System

## Principles

The interface uses restrained operational density, a dark station-navigation rail, mint as the primary action color, and amber only for warnings or demonstration status. Cards communicate a task or state; they are not decorative.

## Tokens

Semantic CSS custom properties in `src/index.css` define background, surfaces, text, borders, accent, status colors, elevation, radii, and focus treatment. Theme values are selected with `data-theme` on the document root.

## Typography

Manrope provides clear Greek and Latin coverage. Roboto Mono is limited to identifiers, status labels, and compact operational metadata. System fonts remain the fallback.

## Accessibility

- Visible `:focus-visible` treatment.
- Minimum 44px targets in primary mobile flows.
- Color is paired with text, icons, or shapes for answer state.
- High-contrast theme.
- Reduced-motion media query.
- Semantic buttons, labels, progress roles, alerts, and dialog semantics.
- Disabled controls identify intentionally unavailable functions.

## Responsive behavior

The layout has dedicated mobile navigation and full-width gameplay rather than a scaled desktop rail. Breakpoints cover narrow phones from 320px, larger phones, tablets, and desktop workspaces. Content grids progressively collapse from three columns to two and then one.

/**
 * IconButton — Button's square sibling; shares its base/variant classes so
 * the two never drift. `aria-label` is required for screen readers.
 */

import type { ReactNode } from "react";
import { buttonClasses, type ButtonBaseProps, type ButtonSize } from "./button.js";

export interface IconButtonProps extends ButtonBaseProps {
  icon: ReactNode;
  "aria-label": string;
}

/** Square boxes on the same 24 / 28 / 32 px control heights as Button. */
const iconSizeStyles: Record<ButtonSize, string> = {
  sm: "size-ctl-sm rounded-sm",
  md: "size-ctl rounded-md",
  lg: "size-ctl-lg rounded-md",
};

export function IconButton({
  icon,
  size = "md",
  variant = "ghost",
  className,
  disabled,
  ref,
  ...props
}: IconButtonProps) {
  const classes = buttonClasses(variant, iconSizeStyles[size], className);
  return (
    <button
      ref={ref}
      data-slot="icon-button"
      disabled={disabled}
      aria-disabled={disabled || undefined}
      className={classes}
      {...props}
      data-odui-component="icon-button"
    >
      {icon}
    </button>
  );
}

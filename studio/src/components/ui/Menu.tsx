/**
 * Menu and ContextMenu on Base UI. Dismissal is plain Base UI (capture-phase listeners survive the overlay's
 * `stopPropagation`); `trigger` is rendered, not wrapped; `container` exists for shadow roots.
 */

import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { useRef } from "react";
import type { ComponentPropsWithoutRef, ElementType, ReactElement, ReactNode } from "react";
import { cn } from "./cn";
import { Tooltip } from "./Tooltip";
import { floatingMotion, POPUP_LAYER, popupSurface } from "./floatingSurface";
export { floatingMotion, POPUP_LAYER, popupSurface } from "./floatingSurface";
import { MenuPanel } from "./MenuPanel";
import { Check, RemixIcon } from "../../icons/RemixIcons";

/**
 * Base UI lets `className` be a function of the part's state. Studio's parts
 * merge a string with `cn`, so the string form is the one they accept.
 */
type StyledProps<T extends ElementType> = Omit<ComponentPropsWithoutRef<T>, "className"> & {
  className?: string;
};

/** Forces the settled open look for a gallery shot; CSS-only, open state stays controlled. */
export type PopupPreviewState = "open";

/** Where the portal puts the popup. `null` keeps it inline, next to its trigger. */
export type PortalContainer = ComponentPropsWithoutRef<typeof BaseMenu.Portal>["container"];

const CONTENTS = { display: "contents" } as const;

/** Base UI reads a `null` container as "not resolved yet" and renders nothing, so give `null` a host by the trigger. */
export function useInlinePortal(container: PortalContainer) {
  const host = useRef<HTMLSpanElement>(null);
  if (container !== null) return { host: null, portal: { container } };
  return {
    host: <span ref={host} style={CONTENTS} />,
    portal: { container: host, style: CONTENTS },
  };
}

/** Matches Tooltip's gap from its trigger, and its viewport margin. */
const SIDE_OFFSET = 6;
const VIEWPORT_MARGIN = 8;

const menuPopup = cn(popupSurface, "min-w-36 p-1 shadow-menu");

/**
 * The one popup recipe every menu root renders: inline portal host, positioner, popup chrome,
 * panel presentation and preview state. `Menu` and `SharedMenuRoot` differ only in their
 * trigger, so the surface they show cannot drift.
 */
function MenuPopupSurface({
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  presentation = "standard",
  children,
}: Pick<PositionedProps, "side" | "align" | "sideOffset" | "container" | "className" | "aria-label" | "data-preview-state"> & {
  presentation?: "standard" | "panel";
  children: ReactNode;
}) {
  const inline = useInlinePortal(container);
  return (
    <>
      {inline.host}
      <BaseMenu.Portal {...inline.portal}>
        <BaseMenu.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={VIEWPORT_MARGIN}
          className={POPUP_LAYER}
        >
          <BaseMenu.Popup
            render={presentation === "panel" ? <MenuPanel /> : undefined}
            aria-label={ariaLabel}
            data-preview-state={previewState}
            className={cn(presentation === "panel" ? cn("motion-positioned-menu", floatingMotion("duration-open")) : menuPopup, className)}
          >
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </>
  );
}

/** One row. `data-highlighted` is set by keyboard and pointer alike, so the seen row is the Enter row. */
const itemBase = cn(
  "flex cursor-default select-none items-center justify-between gap-6 rounded-sm px-2 py-1.5",
  "text-step-11 whitespace-nowrap text-text-1",
  "outline-hidden transition-colors ease-out-quint duration-hover",
  "data-[highlighted]:bg-hover data-[highlighted]:text-text-0",
  "data-[preview-state=hover]:bg-hover data-[preview-state=hover]:text-text-0",
  "data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
);

const itemDanger = cn(
  "text-danger-ink data-[highlighted]:bg-danger/15 data-[highlighted]:text-danger-ink",
);

export type MenuItemTone = "default" | "danger";

interface PositionedProps {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  /** Portal target. Pass the shadow root when the trigger lives in one; `null` keeps it inline. */
  container?: PortalContainer;
  /** Names the popup for assistive tech. A menu with no name is unlabelled. */
  "aria-label"?: string;
  className?: string;
  "data-preview-state"?: PopupPreviewState;
}

interface MenuProps
  extends PositionedProps, Omit<ComponentPropsWithoutRef<typeof BaseMenu.Root>, "children"> {
  /** A single element. It becomes the trigger; no wrapper is added around it. */
  trigger: ReactElement;
  /** Standard hover/focus hint for the menu trigger. */
  tooltip?: string;
  presentation?: "standard" | "panel";
  /** The items: `MenuItem`, `MenuRadioGroup`, `MenuSeparator`. */
  children: ReactNode;
}

/**
 * A menu opened by its trigger. Uncontrolled by default; pass `open` and
 * `onOpenChange` for a menu whose state lives in a store.
 */
export function Menu({
  trigger,
  tooltip,
  presentation = "standard",
  children,
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: MenuProps) {
  return (
    <BaseMenu.Root {...root}>
      {tooltip === undefined ? <BaseMenu.Trigger render={trigger} /> : (
        <Tooltip label={tooltip} wrap><BaseMenu.Trigger render={trigger} /></Tooltip>
      )}
      <MenuPopupSurface
        side={side}
        align={align}
        sideOffset={sideOffset}
        container={container}
        className={className}
        aria-label={ariaLabel}
        data-preview-state={previewState}
        presentation={presentation}
      >
        {children}
      </MenuPopupSurface>
    </BaseMenu.Root>
  );
}

export const createMenuHandle = BaseMenu.createHandle;

interface SharedMenuRootProps<Payload>
  extends PositionedProps, Omit<ComponentPropsWithoutRef<typeof BaseMenu.Root>, "children" | "handle"> {
  handle: BaseMenu.Handle<Payload>;
  presentation?: "standard" | "panel";
  children: (payload: Payload | undefined) => ReactNode;
}

/**
 * A single shared menu root for list/grid cards. Triggers attach via
 * `SharedMenuTrigger` with the same handle and pass their row payload so
 * closed cards avoid mounting per-item menu roots and portals.
 */
export function SharedMenuRoot<Payload>({
  handle,
  presentation = "standard",
  children,
  side = "bottom",
  align = "start",
  sideOffset = SIDE_OFFSET,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: SharedMenuRootProps<Payload>) {
  return (
    <BaseMenu.Root {...root} handle={handle}>
      {({ payload }) => (
        <MenuPopupSurface
          side={side}
          align={align}
          sideOffset={sideOffset}
          container={container}
          className={className}
          aria-label={ariaLabel}
          data-preview-state={previewState}
          presentation={presentation}
        >
          {children(payload)}
        </MenuPopupSurface>
      )}
    </BaseMenu.Root>
  );
}

/** Detached trigger bound to a `SharedMenuRoot` via `createMenuHandle()`. */
export function SharedMenuTrigger<Payload>({
  handle,
  payload,
  trigger,
  tooltip,
}: {
  handle: BaseMenu.Handle<Payload>;
  payload: Payload;
  trigger: ReactElement;
  tooltip?: string;
}) {
  const node = <BaseMenu.Trigger handle={handle} payload={payload} render={trigger} />;
  return tooltip === undefined ? node : <Tooltip label={tooltip} wrap>{node}</Tooltip>;
}

/** Nested choices share the parent menu's keyboard navigation and collision handling. */
export function MenuSubmenu({
  label,
  detail,
  children,
  className,
  container,
  "aria-label": ariaLabel,
}: Pick<PositionedProps, "className" | "container" | "aria-label"> & {
  label: ReactNode;
  detail?: string;
  children: ReactNode;
}) {
  const inline = useInlinePortal(container);
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger className={itemBase} label={ariaLabel}>
        <span className="truncate">{label}</span>
        <span className="om-menu-detail">{detail}<RemixIcon name="arrow-right-s-line" size={14} /></span>
      </BaseMenu.SubmenuTrigger>
      {inline.host}
      <BaseMenu.Portal {...inline.portal}>
        <BaseMenu.Positioner side="right" align="start" sideOffset={SIDE_OFFSET} collisionPadding={VIEWPORT_MARGIN} className={POPUP_LAYER}>
          <BaseMenu.Popup aria-label={ariaLabel} className={cn(menuPopup, className)}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

interface ContextMenuProps
  extends PositionedProps, Omit<ComponentPropsWithoutRef<typeof BaseContextMenu.Root>, "children"> {
  /**
   * The right-clickable area, as the caller's own element. Its children are
   * kept: the trigger renders that element rather than wrapping it.
   */
  trigger: ReactElement;
  children: ReactNode;
}

/** Opened by right click or long press at the pointer, so `side` and `align` are not offered. */
export function ContextMenu({
  trigger,
  children,
  container,
  className,
  "aria-label": ariaLabel,
  "data-preview-state": previewState,
  ...root
}: Omit<ContextMenuProps, "side" | "align" | "sideOffset">) {
  const inline = useInlinePortal(container);
  return (
    <BaseContextMenu.Root {...root}>
      <BaseContextMenu.Trigger render={trigger} />
      {inline.host}
      <BaseContextMenu.Portal {...inline.portal}>
        <BaseContextMenu.Positioner collisionPadding={VIEWPORT_MARGIN} className={POPUP_LAYER}>
          <BaseContextMenu.Popup
            aria-label={ariaLabel}
            data-preview-state={previewState}
            className={cn(menuPopup, className)}
          >
            {children}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

/** Keyboard shortcut hint, mono and tabular; exported for hints that are not a plain string. */
export function MenuShortcut({ className, ...props }: StyledProps<"span">) {
  return (
    <span
      className={cn("shrink-0 font-mono text-step-10 tabular-nums text-text-4", className)}
      aria-hidden="true"
      {...props}
    />
  );
}

interface MenuItemProps extends StyledProps<typeof BaseMenu.Item> {
  /** Rendered as a dim mono hint on the trailing edge. Decorative. */
  shortcut?: string;
  icon?: ReactNode;
  /** `danger` for a destructive action (Delete, Remove). */
  tone?: MenuItemTone;
  "data-preview-state"?: "hover";
}

/** One action. `disabled` items are skipped by the arrow keys, not just dimmed. */
export function MenuItem({ shortcut, icon, tone, className, children, ...props }: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={cn(itemBase, "justify-start gap-2", tone === "danger" && itemDanger, className)}
      data-menu-tone={tone}
      {...props}
    >
      {icon && (
        <span className="motion-menu-icon inline-flex shrink-0 items-center justify-center" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-left">{children}</span>
      {shortcut ? <MenuShortcut className="ml-4">{shortcut}</MenuShortcut> : null}
    </BaseMenu.Item>
  );
}

/** Semantic group of menu items paired with an optional `MenuGroupLabel`. */
export function MenuGroup({ className, ...props }: StyledProps<typeof BaseMenu.Group>) {
  return <BaseMenu.Group className={cn("flex flex-col", className)} {...props} />;
}

/** Non-interactive section label inside a `MenuGroup`. */
export function MenuGroupLabel({ className, ...props }: StyledProps<typeof BaseMenu.GroupLabel>) {
  return (
    <BaseMenu.GroupLabel
      className={cn("px-2 pb-1 pt-1.5 text-step-10 font-medium text-text-4 select-none", className)}
      {...props}
    />
  );
}

/** Single-choice group; selection is `aria-checked` on each item. */
export function MenuRadioGroup(props: ComponentPropsWithoutRef<typeof BaseMenu.RadioGroup>) {
  return <BaseMenu.RadioGroup {...props} />;
}

interface MenuRadioItemProps extends StyledProps<typeof BaseMenu.RadioItem> {
  "data-preview-state"?: "hover";
}

/** One choice in a `MenuRadioGroup`. The check renders only while it is checked. */
export function MenuRadioItem({ className, children, ...props }: MenuRadioItemProps) {
  return (
    <BaseMenu.RadioItem className={cn(itemBase, className)} {...props}>
      <span className="truncate">{children}</span>
      {/* Fixed box so a checked and an unchecked row keep the same width. */}
      <span className="flex size-3 shrink-0 items-center justify-center">
        <BaseMenu.RadioItemIndicator className="flex text-accent-ink"><Check size={12} /></BaseMenu.RadioItemIndicator>
      </span>
    </BaseMenu.RadioItem>
  );
}

/** An on/off row; the tick renders only while `checked`. */
export function MenuCheckboxItem({
  className,
  children,
  ...props
}: StyledProps<typeof BaseMenu.CheckboxItem>) {
  return (
    <BaseMenu.CheckboxItem className={cn(itemBase, className)} {...props}>
      <span className="truncate">{children}</span>
      <span className="flex size-3 shrink-0 items-center justify-center text-accent-ink">
        <BaseMenu.CheckboxItemIndicator className="flex"><Check size={12} /></BaseMenu.CheckboxItemIndicator>
      </span>
    </BaseMenu.CheckboxItem>
  );
}

/** A hairline between two groups of items. */
export function MenuSeparator({ className, ...props }: StyledProps<typeof BaseMenu.Separator>) {
  return <BaseMenu.Separator className={cn("my-1 h-px bg-hairline", className)} {...props} />;
}

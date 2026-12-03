// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import * as icons from "./RemixIcons";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("bundles a real vector for every exported Remix editor icon and its filled state", () => {
  const sprite = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../../packages/design-system/icons.svg"), "utf8"), "image/svg+xml");
  const host = document.createElement("div");
  const root = createRoot(host);
  // Magnet is a deliberately custom stroked SVG rather than a Remix glyph.
  // Keep it in its own contract below instead of treating it as a sprite entry.
  const components = Object.entries(icons).filter(([name]) => !["RemixIcon", "Magnet", "MagnetStraight"].includes(name));
  try {
    for (const weight of ["regular", "fill"] as const) {
      act(() => root.render(<>{components.map(([name, Component]) => <Component key={name} weight={weight} />)}</>));
      expect(host.querySelectorAll('svg')).toHaveLength(components.length);
      expect(host.querySelector('use')).toBeNull();
      for (const svg of host.querySelectorAll('svg')) {
        const id = `ri-${svg.dataset.remixIcon}`;
        expect(svg.querySelector('path')?.getAttribute('d'), id).toBe(sprite.getElementById(id)?.querySelector('path')?.getAttribute('d'));
        expect(svg.getAttribute('fill')).toBe('currentColor');
      }
    }
  } finally { act(() => root.unmount()); }
});

it("keeps the custom snapping magnet as a stroked vector", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<icons.Magnet size={20} />));
    const svg = host.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("fill")).toBe("none");
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.querySelectorAll("path")).toHaveLength(2);
    expect(svg?.dataset.remixIcon).toBeUndefined();
  } finally { act(() => root.unmount()); }
});

it("preserves refs, accessible labels, sizing, and distinct visibility states", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const ref = createRef<SVGSVGElement>();
  try {
    act(() => root.render(<icons.Eye ref={ref} size={20} alt="Show layer" />));
    expect(ref.current?.getAttribute("width")).toBe("20");
    expect(ref.current?.getAttribute("aria-label")).toBe("Show layer");
    expect(ref.current?.getAttribute("data-remix-icon")).toContain("eye-line");
    act(() => root.render(<icons.EyeSlash ref={ref} />));
    expect(ref.current?.getAttribute("aria-hidden")).toBe("true");
    expect(ref.current?.getAttribute("data-remix-icon")).toContain("eye-off-line");
  } finally { act(() => root.unmount()); }
});

it("renders every Motion alias without an external SVG request, including dialog navigation", async () => {
  const { MotionIcon } = await import('../motion/icons');
  const source = readFileSync(path.resolve(import.meta.dirname, '../../../packages/design-system/icons.svg'), 'utf8');
  const sprite = new DOMParser().parseFromString(source, 'image/svg+xml');
  const names = Array.from(source.matchAll(/id="icon-([^"\s]+)"/g), match => match[1]);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    for (const name of names) {
      act(() => root.render(<MotionIcon name={name} size={20} />));
      const svg = host.querySelector('svg')!;
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('fill')).toBe('currentColor');
      expect(svg.querySelector('use')).toBeNull();
      const expectedSymbol = sprite.getElementById(`icon-${name}`)!;
      const readPathAttrs = (el: Element) => ({
        d: el.getAttribute('d'),
        transform: el.getAttribute('transform'),
        fill: el.getAttribute('fill'),
        stroke: el.getAttribute('stroke'),
        strokeWidth: el.getAttribute('stroke-width'),
        strokeLinecap: el.getAttribute('stroke-linecap'),
        strokeLinejoin: el.getAttribute('stroke-linejoin'),
        fillRule: el.getAttribute('fill-rule'),
        clipRule: el.getAttribute('clip-rule'),
        opacity: el.getAttribute('opacity'),
      });
      const actualPaths = Array.from(svg.querySelectorAll('path'), readPathAttrs);
      const expectedPaths = Array.from(expectedSymbol.querySelectorAll('path'), readPathAttrs);
      expect(actualPaths, `icon-${name} paths`).toEqual(expectedPaths);
      expect(svg.querySelector('g')?.getAttribute('transform') ?? null, `icon-${name} group transform`)
        .toBe(expectedSymbol.querySelector('g')?.getAttribute('transform') ?? null);
    }
  } finally { act(() => root.unmount()); }
});

it("renders multi-path stroked Remix symbols faithfully from precompiled glyphs", () => {
  const sprite = new DOMParser().parseFromString(readFileSync(path.resolve(import.meta.dirname, "../../../packages/design-system/icons.svg"), "utf8"), "image/svg+xml");
  const expectedSymbol = sprite.getElementById("ri-ads-studio-line")!;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(<icons.RemixIcon name="ads-studio-line" size={18} />));
    const svg = host.querySelector("svg")!;
    const expectedPaths = Array.from(expectedSymbol.querySelectorAll("path"), (el) => ({
      d: el.getAttribute("d"),
      fill: el.getAttribute("fill"),
      stroke: el.getAttribute("stroke"),
      strokeWidth: el.getAttribute("stroke-width"),
      strokeLinecap: el.getAttribute("stroke-linecap"),
      strokeLinejoin: el.getAttribute("stroke-linejoin"),
    }));
    const actualPaths = Array.from(svg.querySelectorAll("path"), (el) => ({
      d: el.getAttribute("d"),
      fill: el.getAttribute("fill"),
      stroke: el.getAttribute("stroke"),
      strokeWidth: el.getAttribute("stroke-width"),
      strokeLinecap: el.getAttribute("stroke-linecap"),
      strokeLinejoin: el.getAttribute("stroke-linejoin"),
    }));
    expect(actualPaths).toEqual(expectedPaths);
  } finally { act(() => root.unmount()); }
});

it("uses precompiled icon path modules without runtime icons.svg?raw parsing or dangerouslySetInnerHTML", () => {
  const files = [
    path.resolve(import.meta.dirname, "../../../packages/design-system/react/IconGlyph.tsx"),
    path.resolve(import.meta.dirname, "../../../packages/design-system/react/renderGlyphNodes.tsx"),
    path.resolve(import.meta.dirname, "../../../packages/design-system/react/RemixIcons.tsx"),
    path.resolve(import.meta.dirname, "../motion/icons.tsx"),
  ];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    expect(content, file).not.toContain("icons.svg?raw");
    expect(content, file).not.toContain("dangerouslySetInnerHTML");
    expect(content, file).not.toContain("@phosphor-icons/react");
  }
});

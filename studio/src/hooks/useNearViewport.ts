import { useEffect, useState } from "react";

/** Keep metadata work out of long off-screen asset lists. */
export function useNearViewport(element: Element | null, rootMargin = "100px") {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, rootMargin]);
  return visible;
}

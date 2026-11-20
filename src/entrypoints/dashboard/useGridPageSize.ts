import { useLayoutEffect, useRef, useState } from 'react';
import { gridPageSize } from '../../lib/grid-pagination';

export function useGridPageSize() {
  const viewport = useRef<HTMLDivElement>(null);
  const [pageSize, setPageSize] = useState(1);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setPageSize(gridPageSize(width, height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { viewport, pageSize };
}

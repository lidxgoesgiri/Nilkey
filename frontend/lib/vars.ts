import type { CSSProperties } from 'react';

/** Custom properties for `style`, which React's types do not know. */
export const vars = (values: Record<`--${string}`, string | number | undefined>) =>
  values as CSSProperties;

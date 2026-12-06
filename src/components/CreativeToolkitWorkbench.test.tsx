import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CreativeToolkitWorkbench } from './CreativeToolkitWorkbench';

describe('creative toolkit mobile navigation', () => {
  it('renders a back-home control and single-column mobile rule', () => {
    const markup = renderToStaticMarkup(React.createElement(CreativeToolkitWorkbench));
    expect(markup).toContain('data-testid="ctk-back-home-btn"');
    expect(markup).toContain('← 返回首页');
    expect(markup).toContain('grid-template-columns: minmax(0, 1fr) !important');
  });
});

describe('SnapPart 3D packaged app', () => {
  it('shows the toolbar and the bed without console errors', async () => {
    await browser.waitUntil(async () => {
      const state = await browser.execute(() => {
        const app = window.SnapPartApp;
        return {
          toolbar: !!document.querySelector('[data-testid="tool-add"]'),
          viewport: !!document.querySelector('[data-testid="viewport"]'),
          canvas: !!document.querySelector('canvas'),
          bed: app && app.bedCount ? app.bedCount() : 0,
          ready: !!(app && app.ready && app.ready()),
          errors: window.__snappartErrors || [],
        };
      });
      if (state.errors.length) {
        throw new Error(state.errors.join('\n'));
      }
      return state.toolbar && state.viewport && state.canvas && state.bed > 0 && state.ready;
    }, {
      timeout: 60000,
      interval: 500,
      timeoutMsg: 'The packaged window did not render the toolbar and bed',
    });
  });
});

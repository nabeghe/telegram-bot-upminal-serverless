/**
 * Promise wrapper over Telegram.WebApp.Serverless.call('admin', ...)
 */
export function callAdminApi(action, payload = {}) {
  return new Promise((resolve, reject) => {
    const webApp = window?.Telegram?.WebApp;
    const serverless = webApp?.Serverless;
    if (!serverless || typeof serverless.call !== 'function') {
      reject(new Error('Telegram.WebApp.Serverless is unavailable outside Telegram Mini App.'));
      return;
    }

    if (!webApp?.initData) {
      reject(
        new Error(
          'Telegram initData is unavailable. Open the Admin Mini App via /admin (inline button) or send /start to refresh your keyboard.',
        ),
      );
      return;
    }

    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Request timed out. Please try again.'));
    }, 30000);

    try {
      serverless.call('admin', { action, payload }, (err, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (err) {
          const error = new Error(err.message || 'Serverless call failed');
          error.type = err.type;
          error.parameters = err.parameters;
          reject(error);
          return;
        }
        resolve(result);
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        reject(err);
      }
    }
  });
}

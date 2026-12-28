/**
 * Promise wrapper over Telegram.WebApp.Serverless.call('admin', ...)
 */
export function callAdminApi(action, payload = {}) {
  return new Promise((resolve, reject) => {
    const serverless = window?.Telegram?.WebApp?.Serverless;
    if (!serverless || typeof serverless.call !== 'function') {
      reject(new Error('Telegram.WebApp.Serverless is unavailable outside Telegram Mini App.'));
      return;
    }

    serverless.call('admin', { action, payload }, (err, result) => {
      if (err) {
        const error = new Error(err.message || 'Serverless call failed');
        error.type = err.type;
        error.parameters = err.parameters;
        reject(error);
        return;
      }
      resolve(result);
    });
  });
}

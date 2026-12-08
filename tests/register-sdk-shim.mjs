import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SDK_SHIM_URL = pathToFileURL(
  path.resolve(import.meta.dirname, '../src/dev/sdkShim.ts')
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@sidelineos/plugin-sdk') {
      return { url: SDK_SHIM_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

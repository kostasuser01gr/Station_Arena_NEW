import {bindings,defineConfig,exports as workerExports} from 'cf/config';
import {providerPreviewDefinition} from './deployment/arena-provider-preview.mjs';

// Optional Preview config entrypoint; deliberately not the production config.
export default defineConfig(({isPreview})=>providerPreviewDefinition({
 isPreview,inputs:process.env,bindings,exports:workerExports
}));

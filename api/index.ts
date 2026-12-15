import { createApiApp } from '../server/app.ts';

const app = createApiApp({ mountRootApi: true });

export default app;

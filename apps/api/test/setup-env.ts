import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.SMS_DRIVER = 'console';
process.env.JOBS_ENABLED = 'false';
process.env.THROTTLE_DISABLED = 'true';
// Uploaded images go to a throwaway folder per test run (local storage driver).
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_UPLOAD_DIR = path.join(require('os').tmpdir(), `barber-test-uploads-${process.pid}`);
delete process.env.PUBLIC_UPLOADS_URL;

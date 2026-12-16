const path = require('node:path');
const fs = require('node:fs');
const { parseEnv } = require('node:util');

const release = path.resolve(__dirname, '../..');
const environmentFile = process.env.TRUEVINE_SANDBOX_ENV_FILE ?? path.join(release, '.env');
const environment = parseEnv(fs.readFileSync(environmentFile, 'utf8'));

if (environment.NODE_ENV !== 'production') {
  throw new Error('Sandbox PM2 configuration requires NODE_ENV=production.');
}
if (environment.EXPECTED_DATABASE_NAME !== 'truevine_voice_sandbox') {
  throw new Error('Sandbox PM2 configuration is bound to truevine_voice_sandbox.');
}
if (environment.API_HOST !== '127.0.0.1' || environment.API_PORT !== '3011') {
  throw new Error('Sandbox API must bind to 127.0.0.1:3011.');
}

const common = {
  interpreter: process.execPath,
  exec_mode: 'fork',
  instances: 1,
  autorestart: true,
  min_uptime: '10s',
  max_restarts: 5,
  restart_delay: 2000,
  kill_timeout: 10000,
  time: true,
  env: {
    ...environment,
    APP_VERSION: environment.APP_VERSION,
    API_HOST: '127.0.0.1',
    API_PORT: '3011',
  },
};

const apiOrigin = 'http://127.0.0.1:3011';

module.exports = {
  apps: [
    {
      ...common,
      name: 'truevine-sandbox-web',
      cwd: path.join(release, 'apps/web'),
      script: path.join(release, 'node_modules/next/dist/bin/next'),
      args: 'start --hostname 127.0.0.1 --port 3010',
      env: {
        ...common.env,
        TRUEVINE_API_URL: apiOrigin,
      },
    },
    {
      ...common,
      name: 'truevine-sandbox-admin',
      cwd: path.join(release, 'apps/admin'),
      script: path.join(release, 'node_modules/next/dist/bin/next'),
      args: 'start --hostname 127.0.0.1 --port 3012',
      env: {
        ...common.env,
        TRUEVINE_API_URL: apiOrigin,
      },
    },
    {
      ...common,
      name: 'truevine-sandbox-api',
      cwd: path.join(release, 'apps/api'),
      script: 'dist/main.js',
    },
    {
      ...common,
      name: 'truevine-sandbox-worker',
      cwd: path.join(release, 'apps/worker'),
      script: 'dist/main.js',
    },
  ],
};

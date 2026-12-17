/**
 * pm2 process configuration.
 *   pm2 start ecosystem.config.js
 *   pm2 save && pm2 startup
 */
module.exports = {
    apps: [
        {
            name: 'optimus-bot',
            script: 'index.js',
            cwd: __dirname,
            autorestart: true,
            max_restarts: 50,
            restart_delay: 5000,
            env: { NODE_ENV: 'production' },
        },
    ],
};

require('dotenv').config({ path: './.runtime.env' });

module.exports = {
  apps: [{
    name: 'episode-player',
    script: './server.js',
    instances: 1,
    exec_mode: 'fork',  // 使用 fork 模式
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    // 从 .runtime.env 读取的环境变量
    env: {
      PLAYER_TOKEN: process.env.PLAYER_TOKEN,
      HOST: process.env.HOST,
      PORT: process.env.PORT,
      MYSQL_HOST: process.env.MYSQL_HOST,
      MYSQL_PORT: process.env.MYSQL_PORT,
      MYSQL_USER: process.env.MYSQL_USER,
      MYSQL_PASSWORD: process.env.MYSQL_PASSWORD,
      MYSQL_DATABASE: process.env.MYSQL_DATABASE,
      MYSQL_CONNECTION_LIMIT: process.env.MYSQL_CONNECTION_LIMIT,
      AI_BASE_URL: process.env.AI_BASE_URL,
      AI_API_KEY: process.env.AI_API_KEY,
      AI_MODEL: process.env.AI_MODEL,
      IDOL_FEED_INGEST_TOKEN: process.env.IDOL_FEED_INGEST_TOKEN,
      IDOL_FEED_MEDIA_PROXY_BASE: process.env.IDOL_FEED_MEDIA_PROXY_BASE,
      IDOL_FEED_SYNC_TIMEOUT_MS: process.env.IDOL_FEED_SYNC_TIMEOUT_MS,
      IDOL_FEED_SYNC_RATE_MAX: process.env.IDOL_FEED_SYNC_RATE_MAX,
      IDOL_FEED_SYNC_RATE_WINDOW_MS: process.env.IDOL_FEED_SYNC_RATE_WINDOW_MS,
      IDOL_FEED_ALLOWED_PRIVATE_HOSTS: process.env.IDOL_FEED_ALLOWED_PRIVATE_HOSTS
    }
  }]
};

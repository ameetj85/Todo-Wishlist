// pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: "mcp-service",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3100",
      cwd: __dirname,
      env: { NODE_ENV: "production" },
    },
  ],
};

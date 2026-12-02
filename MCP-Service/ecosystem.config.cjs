// pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: "mcp-service",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3100 -H 127.0.0.1", // localhost only; see README
      cwd: __dirname,
      env: { NODE_ENV: "production" },
    },
  ],
};

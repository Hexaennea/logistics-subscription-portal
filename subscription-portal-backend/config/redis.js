const { createClient } = require('redis');
const dotenv = require('dotenv');

dotenv.config();

const redisClient = createClient({
    url: process.env.REDIS_URL,
    // Fail commands immediately while disconnected instead of queueing them forever,
    // so a Redis outage returns an error rather than hanging the request until it times out.
    disableOfflineQueue: true,
    socket: {
        connectTimeout: 5000,
        reconnectStrategy: (retries) => Math.min(retries * 500, 10000)
    }
});

let lastErrorMessage = null;
redisClient.on('error', (err) => {
    // Log each distinct error once instead of on every reconnect attempt
    if (err.message !== lastErrorMessage) {
        lastErrorMessage = err.message;
        console.error('Redis Client Error:', err.message);
    }
});
redisClient.on('ready', () => {
    lastErrorMessage = null;
});

redisClient.connect().catch(err => console.error('Failed to connect to Redis:', err.message));

module.exports = redisClient;

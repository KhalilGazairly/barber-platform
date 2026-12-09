Redis is used for BullMQ job queues (notifications, reminders, subscription
expiry), rate limiting storage and the WebSocket adapter. Local: see
`infrastructure/docker/docker-compose.yml`. Production: managed Redis with
persistence (AOF) enabled; set `REDIS_URL`.

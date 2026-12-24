window.OrbitSocket = {
  connection: null,
  connect() {
    if (!window.io || !window.API?.token()) return null;
    if (this.connection) return this.connection;
    const origin = API.base.replace(/\/api\/?$/, "");
    this.connection = window.io(origin, {
      auth: { token: API.token() },
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      timeout: 10000
    });
    return this.connection;
  },
  disconnect() {
    this.connection?.disconnect();
    this.connection = null;
  }
};

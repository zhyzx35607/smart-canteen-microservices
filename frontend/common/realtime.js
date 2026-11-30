import { Client } from "@stomp/stompjs";
import { API_BASE } from "./api.js";
import { listenDemo } from "./demo.js";
import { demoMode } from "./runtime.js";

export function subscribeQueues(topics, onUpdate, onStatus = () => {}) {
  if (demoMode()) {
    onStatus("离线演示");
    return listenDemo(() => onUpdate());
  }
  const endpoint = new URL(API_BASE + "/ws/screen", window.location.href);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  const client = new Client({
    brokerURL: endpoint.href,
    reconnectDelay: 3000,
    connectionTimeout: 5000,
    onConnect: () => {
      onStatus("实时推送已连接");
      for (const topic of topics) {
        client.subscribe(topic, message => {
          let payload;
          try {
            payload = JSON.parse(message.body);
          } catch {
            onUpdate();
            return;
          }
          onUpdate(topic, payload);
        });
      }
      onUpdate();
    },
    onWebSocketClose: () => onStatus("连接断开，正在重试"),
    onStompError: () => onStatus("队列推送暂不可用")
  });
  client.activate();
  return () => void client.deactivate();
}

import { Client } from "@stomp/stompjs";
import SockJS from "sockjs-client/dist/sockjs.js";
import { API_BASE } from "./api.js";
import { listenDemo } from "./demo.js";
import { demoMode } from "./runtime.js";

export function subscribeQueues(topics, onUpdate, onStatus = () => {}) {
  if (demoMode()) {
    onStatus("离线演示");
    return listenDemo(() => onUpdate());
  }
  const client = new Client({
    webSocketFactory: () => new SockJS(API_BASE + "/ws/screen-sockjs"),
    reconnectDelay: 3000,
    connectionTimeout: 5000,
    onConnect: () => {
      onStatus("实时推送已连接");
      for (const topic of topics) {
        client.subscribe(topic, message => {
          try {
            onUpdate(topic, JSON.parse(message.body));
          } catch {
            onUpdate();
          }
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

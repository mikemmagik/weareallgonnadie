import {
  type OpenClawBeforeDispatchEvent,
  type OpenClawMessageReceivedContext,
  type OpenClawMessageReceivedEvent,
  OpenClawTelegramBridge,
} from '../telegram/openclaw.ts';

export interface OpenClawPluginApi {
  on(
    name: 'message_received',
    handler: (
      event: OpenClawMessageReceivedEvent,
      context: OpenClawMessageReceivedContext,
    ) => void,
  ): void;
  on(
    name: 'before_dispatch',
    handler: (
      event: OpenClawBeforeDispatchEvent,
    ) => Promise<{ handled: true; text: string } | undefined>,
  ): void;
}

export function registerTelegramIngressHooks(
  api: OpenClawPluginApi,
  bridge: OpenClawTelegramBridge,
): void {
  api.on('message_received', (event, context) => bridge.observe(event, context));
  api.on('before_dispatch', async (event) => {
    const reply = await bridge.handle(event);
    return reply ? { handled: true, text: reply.text } : undefined;
  });
}

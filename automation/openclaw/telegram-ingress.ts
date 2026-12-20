import { configuration } from '../config.ts';
import { Api } from '../core/api.ts';
import { Publisher, State } from '../core/state.ts';
import { handleOpenClawTelegramInbound } from '../telegram/handler.ts';
import { OpenClawTelegramBridge } from '../telegram/openclaw.ts';
import { createFixedRestartOperation } from '../telegram/restart.ts';
import { registerTelegramIngressHooks } from './telegram-hooks.ts';
import { telegramIngressTarget } from './telegram-target.ts';
import { definePluginEntry } from 'openclaw/plugin-sdk/plugin-entry';

export default definePluginEntry({
  id: 'waagd-telegram-ingress',
  name: 'WAAGD Telegram ingress',
  description:
    'Owner URL submission through the existing OpenClaw Telegram route.',
  register(api: OpenClawPluginApi) {
    const config = configuration();
    telegramIngressTarget(config.apiOrigin, config.telegramIngressEnvironment);
    if (config.allowedIds.size === 0)
      throw new Error(
        'WAAGD_TELEGRAM_ALLOWED_IDS must contain at least one owner ID.',
      );
    const publisher = new Publisher(
      new Api(config.apiOrigin, config.token, fetch, undefined, config.access),
      new State(config.stateDir),
      { discoveryIngressToken: config.discoveryIngressToken },
    );
    const restart = createFixedRestartOperation(config.telegramRestartEnabled);
    const bridge = new OpenClawTelegramBridge({
      allowedIds: config.allowedIds,
      submit: (event) =>
        handleOpenClawTelegramInbound(event, config.allowedIds, publisher),
      ...(restart ? { restart } : {}),
    });

    registerTelegramIngressHooks(api, bridge);
  },
});

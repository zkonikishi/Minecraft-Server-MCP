import {checkLine} from '../version-rules.js';
import { observeCommandReply } from './command-reply.js';
import { replyQuery, replyWindows } from './reply-window.js';
import { z } from "zod";
import mineflayer from '#game-runtime';
import { ToolFactory } from '../tool-factory.js';
import { MessageStore } from '../message-store.js';

export function registerChatTools(factory: ToolFactory, getBot: () => mineflayer.Bot, messageStore: MessageStore, replySession?: () => mineflayer.Bot | null): void {
  const observe = replySession && replyWindows(replySession);
  factory.registerTool(
    "send-chat",
    "Send a chat message in-game",
    {
      message: z.string().describe("Message to send in chat")
    },
    async ({ message }) => {
      const bot = getBot();
      if(/[\r\n\0]/.test(message))throw Error('Use a single chat line');
      if(message.trimStart().startsWith('/'))checkLine(factory.target?.(),message);
      bot.chat(message);
      return factory.createResponse(`Sent message: "${message}"`);
    }
  );

  factory.registerTool(
    "read-chat",
    observe ? "Read chat history, or open/finish an exact system-reply observation on the isolated player connection" : "Get recent chat messages from players",
    {
      observation: replyQuery.optional().describe("Loopback QA only: open before the stimulus; finish with that cursor after the full interval"),
      count: z.number().optional().describe("Number of recent messages to retrieve (default: 10, max: 100)")
    },
    async ({ count = 10, observation }) => {
      if (observation) {
        if (!observe) return factory.createErrorResponse("Reply observation requires the loopback QA profile");
        return factory.createResponse(JSON.stringify(observe(observation)));
      }
      const maxCount = Math.min(count, messageStore.getMaxMessages());
      const messages = messageStore.getRecentMessages(maxCount);

      if (messages.length === 0) {
        return factory.createResponse("No chat messages found");
      }

      let output = `Found ${messages.length} chat message(s):\n\n`;
      messages.forEach((msg, index) => {
        const timestamp = new Date(msg.timestamp).toISOString();
        output += `${index + 1}. ${timestamp} - ${msg.username}: ${msg.content}\n`;
      });

      return factory.createResponse(output);
    },
    args => !!observe && (args as {observation?:{op?:unknown}} | null)?.observation?.op === "finish"
  );

  factory.registerTool(
    "run-command-and-wait",
    "Run a slash command as the bot and wait for a matching chat or command response",
    {
      command: z.string().min(1).describe("Command with or without a leading slash"),
      match: z.string().optional().describe("Case-insensitive response substring; omit to collect all responses"),
      timeoutMs: z.number().int().min(100).max(60000).optional().describe("Maximum wait, default 3000 ms")
    },
    async ({ command, match, timeoutMs = 3000 }) => {
      const bot = getBot();
      if(/[\r\n\0]/.test(command))throw Error('Use a single command line');
      command=command.trim();
      checkLine(factory.target?.(),command);
      const wire = bot._client;
      const session = {
        current() {
          try { return getBot() === bot && bot._client === wire && wire.state === 'play' && (!replySession || replySession() === bot); }
          catch { return false; }
        },
        observeLoss(interrupt: () => void) {
          const botEvents = ['end','kicked','respawn','error'] as const;
          const wireEvents = ['end','error','start_configuration'] as const;
          for (const event of botEvents) bot.on(event, interrupt);
          for (const event of wireEvents) wire.on(event, interrupt);
          return () => {
            for (const event of botEvents) bot.off(event, interrupt);
            for (const event of wireEvents) wire.off(event, interrupt);
          };
        }
      };
      const result = await observeCommandReply(
        messageStore, () => bot.chat(command.startsWith("/") ? command : `/${command}`), match, timeoutMs, undefined, session
      );
      if (result.kind === 'interrupted')
        return factory.createErrorResponse("Command reply observation interrupted; no response attributed to this command.");
      const responses = result.messages;
      if (result.kind === 'matched') {
        return factory.createResponse(responses.map(message => `${message.username}: ${message.content}`).join("\n"));
      }
      return factory.createErrorResponse(`Timed out after ${timeoutMs}ms waiting for ${match ? `'${match}'` : "a command response"}${responses.length ? `; received: ${responses.map(message => message.content).join(" | ")}` : ""}`);
    }
  );
}

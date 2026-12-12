export interface StoredMessage {
  timestamp: number;
  username: string;
  content: string;
}

const MAX_STORED_MESSAGES = 100;

export class MessageStore {
  private messages: StoredMessage[] = [];
  private maxMessages = MAX_STORED_MESSAGES;
  private readonly listeners = new Set<(message: StoredMessage) => void>();

  observeAdded(listener: (message: StoredMessage) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  addMessage(username: string, content: string): void {
    const message: StoredMessage = {
      timestamp: Date.now(),
      username,
      content
    };

    this.messages.push(message);

    if (this.messages.length > this.maxMessages) {
      this.messages.shift();
    }
    for (const listener of this.listeners) listener(message);
  }

  getRecentMessages(count: number = 10): StoredMessage[] {
    if (count <= 0) {
      return [];
    }
    return this.messages.slice(-count);
  }

  getMaxMessages(): number {
    return this.maxMessages;
  }

  getMessagesSince(timestamp: number): StoredMessage[] {
    return this.messages.filter(message => message.timestamp >= timestamp);
  }
}

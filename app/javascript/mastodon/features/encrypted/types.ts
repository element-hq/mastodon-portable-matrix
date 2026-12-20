/*
 * The plain-data surface of the encrypted chat core (`matrix-sdk/core.ts`),
 * which is bundled apart from the app and imported at runtime.
 */

export interface Options {
  /** This server, `https://example.social`. */
  server: string;
  /** The signed-in account's handle, `alice@example.social`. */
  acct: string;
  /** The web client's API token. */
  token: string;
  /**
   * The handle of a portable-matrix bridge: with one, chats can include
   * Matrix users (and whoever else it bridges), named by their Matrix ID.
   */
  bridge?: string;
  /**
   * Where atproto identities are looked up, for people reached through the
   * bridge: a PLC directory (a DID's handle) and an XRPC host that
   * resolves handles. The public ones by default.
   */
  plc?: string;
  atproto?: string;
}

export interface RoomInfo {
  id: string;
  invited: boolean;
  /**
   * Everyone in the room but us (for an invite, the inviter), as shown: a
   * handle (user@domain, or an atproto user's own handle) or a
   * Matrix ID.
   */
  others: string[];
}

export interface Message {
  key: string;
  /** The sender, as shown. */
  sender: string;
  mine: boolean;
  /** Undefined for a message this device cannot decrypt. */
  body: string | undefined;
  ts: number;
}

export interface Chat {
  /**
   * Call `listener` whenever rooms or messages may have changed, until the
   * returned function is called.
   */
  subscribe(listener: () => void): () => void;
  rooms(): Promise<RoomInfo[]>;
  /** Join the room if we are invited, and start following its timeline. */
  open(roomId: string): Promise<void>;
  messages(roomId: string): Message[];
  send(roomId: string, text: string): Promise<void>;
  /** Say whether we are typing in the room. */
  setTyping(roomId: string, typing: boolean): void;
  /** Handles of the others typing in the room now. */
  typing(roomId: string): string[];
  /**
   * The room we share with just `peer`, made if need be. `peer` is what
   * someone typed: user@domain, a Matrix ID or an atproto handle.
   */
  chatWith(peer: string): Promise<string>;
  /** Add `peer` to a room we are in. */
  invite(roomId: string, peer: string): Promise<void>;
  /** Whether `peer` can be reached. */
  canChat(peer: string): Promise<boolean>;
  /**
   * Whether the account already has an identity, made on another device,
   * that this device must be given before it can do anything.
   */
  locked(): boolean;
  /**
   * Take on the account's identity with its recovery key. Without a key,
   * start a new identity instead: the account's other devices, and the chats
   * they are in, are left behind.
   */
  unlock(recoveryKey?: string): Promise<void>;
  /** What another device of this account needs to `unlock`. */
  recoveryKey(): string | undefined;
}

export interface Core {
  start(options: Options): Promise<Chat>;
}
